import {
  type ZodObject,
  type ZodRawShape,
  type input,
  type output,
  object,
} from 'zod'
import {
  type JobDelay,
  delaySeconds,
  enqueueAll,
  jobsQueue,
} from './enqueue.js'
import { type JsonInput, jsonRoundTrip } from './json.js'
import { type JobMessage, checkedMessageBytes, maxRetries } from './message.js'
import { currentJobObject } from './object-context.js'

interface JobInstance {
  readonly '~input': unknown
  readonly '~enqueueArgs': unknown
  perform(): unknown
}

interface JobStatics {
  readonly name: string
  readonly prototype: JobInstance
  readonly '~schema'?: ZodObject
  readonly retries: number
}

export interface JobClass extends JobStatics {
  new (args: never): JobInstance
}

/** An application's base class may be abstract. */
type JobBase = JobStatics & (abstract new (args: never) => JobInstance)

type WithArgs<Base extends JobBase, Schema extends ZodObject> = Omit<
  Base,
  'prototype' | 'args' | '~schema'
> & {
  readonly '~schema': Schema
  new (args: output<Schema>): InstanceType<Base> & {
    readonly args: output<Schema>
    readonly '~input': input<Schema>
    readonly '~enqueueArgs': JsonInput<input<Schema>>
  }
}

type ParametersFor<T> = unknown extends T ? [] : [args: T]
export type EnqueueArgs<J extends JobClass> = ParametersFor<
  J['prototype']['~enqueueArgs']
>
type BatchItem<T> = unknown extends T ? undefined : T
const noArgs = object({})

/** Runs work now or sends it to the application's queue. */
export class Job {
  static readonly '~schema'?: ZodObject
  static retries = 5

  declare readonly '~input': unknown
  declare readonly '~enqueueArgs': unknown

  constructor(readonly args: unknown) {}

  perform(): unknown {
    throw new Error(`${this.constructor.name} must implement perform().`)
  }

  static args<Base extends JobBase, Schema extends ZodObject>(
    this: Base,
    schema: Schema,
  ): WithArgs<Base, Schema>
  static args<Base extends JobBase, Shape extends ZodRawShape>(
    this: Base,
    shape: Shape,
  ): WithArgs<Base, ZodObject<Shape>>
  static args(this: typeof Job, fields: ZodObject | ZodRawShape): object {
    if (this['~schema'] !== undefined) {
      throw new Error(
        `${this.name} already defines its arguments. Call args() only once.`,
      )
    }

    const schema = isSchema(fields) ? fields : object(fields)

    return class extends this {
      static override readonly '~schema' = schema
    }
  }

  static async now<Self extends JobClass>(
    this: Self,
    ...args: ParametersFor<NoInfer<Self>['prototype']['~input']>
  ): Promise<void> {
    const parsed = await parseArgs(this, args.length === 0 ? {} : args[0])
    await performJob(this, parsed)
  }

  static async later<Self extends JobClass>(
    this: Self,
    ...args: EnqueueArgs<NoInfer<Self>>
  ): Promise<void> {
    await sendJob(this, args.length === 0 ? {} : args[0])
  }

  static async laterIn<Self extends JobClass>(
    this: Self,
    delay: JobDelay,
    ...args: ParametersFor<NoInfer<Self>['prototype']['~enqueueArgs']>
  ): Promise<void> {
    const seconds = delaySeconds(delay)

    const { body } = await prepareMessage(
      this,
      args.length === 0 ? {} : args[0],
    )

    await jobsQueue().send(body, { contentType: 'json', delaySeconds: seconds })
  }

  static async laterAll<Self extends JobClass>(
    this: Self,
    list: readonly BatchItem<NoInfer<Self>['prototype']['~enqueueArgs']>[],
  ): Promise<void> {
    const messages = []

    for (const args of list) {
      messages.push(
        await prepareMessage(
          this,
          args === undefined && this['~schema'] === undefined ? {} : args,
        ),
      )
    }

    await enqueueAll(messages)
  }
}

export async function sendJob(job: JobClass, args: unknown): Promise<void> {
  const { body } = await prepareMessage(job, args)
  await jobsQueue().send(body, { contentType: 'json' })
}

function isSchema(value: ZodObject | ZodRawShape): value is ZodObject {
  return typeof value.safeParseAsync === 'function'
}

export async function parseArgs(
  job: JobClass,
  args: unknown,
): Promise<unknown> {
  return (job['~schema'] ?? noArgs).parseAsync(args)
}

export async function performJob(job: JobClass, args: unknown): Promise<void> {
  // Only parseArgs supplies constructor input to the runner.
  await new job(args as never).perform()
}

export function retryLimit(job: JobClass): number {
  const { retries } = job

  if (!Number.isInteger(retries) || retries < 0 || retries > maxRetries) {
    throw new RangeError(
      `${job.name}.retries must be a whole number from 0 to ${maxRetries}, because Cloudflare Queues deletes a message after 4 days by default.`,
    )
  }

  return retries
}

async function prepareMessage(
  job: JobClass,
  args: unknown,
): Promise<{ body: JobMessage; bytes: number }> {
  retryLimit(job)
  const encoded = jsonRoundTrip(args)

  if (encoded === undefined) {
    throw new TypeError(`${job.name} arguments must round-trip through JSON.`)
  }

  await parseArgs(job, JSON.parse(encoded))
  const object = currentJobObject()

  // Zod may transform the input. The queue carries the original JSON.
  const body: JobMessage =
    object === undefined
      ? { job: job.name, args: JSON.parse(encoded) }
      : { job: job.name, args: JSON.parse(encoded), object }

  const bytes = checkedMessageBytes(body)

  return { body, bytes }
}
