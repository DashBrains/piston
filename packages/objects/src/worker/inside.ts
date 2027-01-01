import * as z from 'zod'
import { type DurableObject, type ObjectClass } from '../durable-object.js'
import { callerError, objectStubForName } from '../rpc/client.js'
import {
  type ObjectReference,
  currentJobObject,
} from '../rpc/current-object.js'
import { outgoingObjectError } from '../rpc/errors.js'
import { type ForwardedRequest } from '../rpc/inside.js'

const migrationArgs = z.object({ versions: z.array(z.string()) })

interface InsideExecutionContext {
  waitUntil(promise: Promise<unknown>): void
  passThroughOnException(): void
  readonly exports: Cloudflare.Exports
  readonly props: unknown
}

/** Why a job's arguments cannot be used. Another attempt would not help. */
interface InvalidArguments {
  readonly name: string
  readonly message: string
  readonly stack?: string | undefined
}

/** What the other packages do inside an object. The Worker's entry connects it. */
export interface InsideHandlers {
  /** Answers a request of an `r.inside` block. */
  readonly answer?:
    | ((
        object: ObjectClass,
        request: {
          readonly route: string
          readonly request: Request
          readonly env: unknown
          readonly executionCtx: InsideExecutionContext
        },
      ) => Promise<Response>)
    | undefined
  /** Performs a job that the queue consumer sent to this object. */
  readonly runJob?:
    | ((job: string, args: unknown) => Promise<InvalidArguments | undefined>)
    | undefined
}

interface JobStub {
  '~piston:job'(
    name: string,
    job: string,
    args: unknown,
  ): Promise<InvalidArguments | undefined>
}

/** Lets jobs find and reach the objects that this Worker exports. */
export function jobObjects(...exported: readonly ObjectClass[]): {
  current(): ObjectReference | undefined
  runnerFor(
    className: string,
  ):
    | ((
        name: string,
        job: string,
        args: unknown,
      ) => Promise<InvalidArguments | undefined>)
    | undefined
} {
  const classes = new Map(exported.map((object) => [object.name, object]))

  return {
    current() {
      const running = currentJobObject()

      if (running === undefined) return undefined

      const { class: className, name, id, object } = running

      // The name leads to another object when the running one was opened in a
      // jurisdiction or by a raw ID with the wrong name.
      if (!objectStubForName(object, name).id.equals(id)) {
        throw new Error(
          `Cannot enqueue a job in ${className} because ${className}.named('${name}') opens a different object. Call enqueueJob({ job, args }) to run the job outside it.`,
        )
      }

      return { class: className, name }
    },
    runnerFor(className) {
      const object = classes.get(className)

      if (object === undefined) return undefined

      return async (name, job, args) => {
        // The wrapper below adds this method to every exported class.
        const stub = objectStubForName(object, name) as unknown as JobStub

        try {
          return await stub['~piston:job'](name, job, args)
        } catch (error) {
          throw callerError(object, name, error)
        }
      }
    },
  }
}

export interface InsideExport<Wrapper> {
  readonly object: ObjectClass
  readonly handlers: InsideHandlers
  readonly state: (wrapper: Wrapper) => DurableObjectState
  readonly env: (wrapper: Wrapper) => unknown
  readonly appliedMigrations: (wrapper: Wrapper) => readonly string[]
  /** Runs code in the scope of the application's instance, once it exists. */
  readonly run: <Result>(
    wrapper: Wrapper,
    name: string,
    callback: (instance: DurableObject<unknown>) => Promise<Result>,
  ) => Promise<Result>
}

/** Adds the entrypoints for requests and jobs that run inside the object. */
export function addInsideMethods<Wrapper extends object>(
  prototype: Wrapper,
  entry: InsideExport<Wrapper>,
): void {
  const { object, handlers, state, env } = entry

  async function enter<Result>(
    wrapper: Wrapper,
    name: string,
    callback: () => Promise<Result>,
  ): Promise<Result> {
    try {
      return await entry.run(wrapper, name, callback)
    } catch (error) {
      throw outgoingObjectError(error)
    }
  }

  Object.defineProperties(prototype, {
    '~piston:request': {
      value(
        this: Wrapper,
        { route, name, cf }: ForwardedRequest,
        request: Request,
      ): Promise<Response> {
        return enter(this, name, async () => {
          if (handlers.answer === undefined) {
            throw new Error(
              `This Worker cannot answer r.inside(${object.name}). Load it through piston() or pistonTest().`,
            )
          }

          return handlers.answer(object, {
            route,
            request: withCf(request, cf),
            env: env(this),
            executionCtx: executionContext(state(this)),
          })
        })
      },
    },
    '~piston:job': {
      value(
        this: Wrapper,
        name: string,
        job: string,
        args: unknown,
      ): Promise<InvalidArguments | undefined> {
        return enter(this, name, async () => {
          if (job === '~piston:migrate-object') {
            requireMigrations(entry.appliedMigrations(this), args)

            return undefined
          }

          if (handlers.runJob === undefined) {
            throw new Error(
              `This Worker cannot run ${job} in ${object.name}. Add @pistonjs/jobs and load the Worker through piston() or pistonTest().`,
            )
          }

          return handlers.runJob(job, args)
        })
      },
    },
  })
}

/** Waking the object applied what its code holds, which can be older code. */
function requireMigrations(applied: readonly string[], args: unknown): void {
  const missing = migrationArgs
    .parse(args)
    .versions.find((version) => !applied.includes(version))

  if (missing !== undefined) {
    throw new Error(
      `The Durable Object still runs older code, without the migration ${missing}.`,
    )
  }
}

/** RPC drops `request.cf`, so it travels beside the request. */
function withCf(request: Request, cf: unknown): Request {
  if (cf === undefined || request.cf !== undefined) return request

  return Object.defineProperty(request, 'cf', {
    value: cf,
    configurable: true,
    enumerable: true,
  })
}

export function executionContext(
  ctx: DurableObjectState,
): InsideExecutionContext {
  return {
    waitUntil(promise) {
      ctx.waitUntil(promise)
    },
    passThroughOnException() {},
    get exports() {
      return ctx.exports
    },
    get props() {
      return ctx.props
    },
  }
}
