import { execFile, spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { promisify } from 'node:util'
import * as z from 'zod'

const exec = promisify(execFile)

const manifestSchema = z.object({
  bin: z.union([z.string().min(1), z.object({ cf: z.string().min(1) })]),
})

const errorSchema = z.object({
  error: z.object({
    kind: z.string(),
    message: z.string(),
    status: z.number().optional(),
    errors: z.array(z.object({ code: z.number().optional() })).optional(),
  }),
})

const pageSchema = z.object({
  cursor: z.string().nullable().optional(),
  page: z.int().optional(),
  per_page: z.int().positive().optional(),
  total_pages: z.int().nonnegative().optional(),
  total_count: z.int().nonnegative().optional(),
})

/** cf can write notices before and after its JSON error. */
function errorEnvelope(stream: string): unknown {
  let source = stream.match(/^\{\s*"error"\s*:[\s\S]*\}/m)?.[0]

  while (source) {
    const value = json(source)

    if (value !== undefined) return value

    source = source.slice(0, source.lastIndexOf('}', source.length - 2) + 1)
  }

  return undefined
}

export class CfError extends Error {
  readonly status: number | undefined
  readonly codes: readonly number[]
  readonly detail: string | undefined

  constructor(command: string, stdout: string, stderr: string) {
    const failure = [stderr, stdout]
      .map((stream) => {
        return errorSchema.safeParse(errorEnvelope(stream))
      })
      .find((result) => result.success)?.data.error

    const detail =
      failure?.message || stderr.trim() || stdout.trim() || undefined

    super(
      detail === undefined
        ? `${command} failed.`
        : `${command} failed. ${detail}`,
    )

    this.status = failure?.status

    this.codes =
      failure?.errors?.flatMap(({ code }) =>
        code === undefined ? [] : [code],
      ) ?? []

    this.detail = detail
  }
}

export class Cf {
  readonly #root: string
  readonly #bin: string
  readonly #account: string | undefined

  constructor(root: string, bin: string, account?: string) {
    this.#root = root
    this.#bin = bin
    this.#account = account
  }

  forAccount(account: string): Cf {
    return new Cf(this.#root, this.#bin, account)
  }

  async run(command: string, args: readonly string[] = []): Promise<void> {
    await this.#exec(command, args)
  }

  async read<T>(
    command: string,
    args: readonly string[],
    schema: z.ZodType<T>,
  ): Promise<T> {
    return (await this.#read(command, args, schema)).value
  }

  async page<T>(
    command: string,
    args: readonly string[],
    schema: z.ZodType<T>,
  ): Promise<{ value: T; page: z.infer<typeof pageSchema> | undefined }> {
    const { value, stderr } = await this.#read(command, args, schema)
    const metadata = /^result_info: (.+)$/m.exec(stderr)?.[1]

    const page =
      metadata === undefined
        ? undefined
        : decode(`cf ${command}`, metadata, pageSchema)

    return { value, page }
  }

  async #read<T>(
    command: string,
    args: readonly string[],
    schema: z.ZodType<T>,
  ): Promise<{ value: T; stderr: string }> {
    const { stdout, stderr } = await this.#exec(command, args)

    return { value: decode(`cf ${command}`, stdout, schema), stderr }
  }

  async #exec(
    command: string,
    args: readonly string[],
  ): Promise<{ stdout: string; stderr: string }> {
    const argv = [...command.split(' '), ...args]

    try {
      return await exec(process.execPath, [this.#bin, ...argv], {
        cwd: this.#root,
        env: this.#env(),
        maxBuffer: 16 * 1024 * 1024,
      })
    } catch (cause) {
      if (cause instanceof Error && 'stdout' in cause && 'stderr' in cause) {
        // execFile exposes the command, arguments and streams on the exception.
        throw new CfError(
          `cf ${command}`,
          String(cause.stdout),
          String(cause.stderr),
        )
      }

      throw cause
    }
  }

  inherit(command: string, args: readonly string[] = []): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [this.#bin, ...command.split(' '), ...args],
        { cwd: this.#root, env: this.#env(), stdio: 'inherit' },
      )

      const fail = () => reject(new Error(`cf ${command} failed.`))

      child.once('error', fail)

      child.once('close', (code) => {
        if (code === 0) resolve()
        else fail()
      })
    })
  }

  #env(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      ...(this.#account === undefined
        ? {}
        : { CLOUDFLARE_ACCOUNT_ID: this.#account }),
    }
  }
}

export function findCf(root: string): Cf {
  const require = createRequire(path.join(root, 'package.json'))
  let manifest: string

  try {
    manifest = require.resolve('cf/package.json')
  } catch (cause) {
    throw new Error(
      'Install the Cloudflare CLI from the application root with pnpm add -D cf@^1.4.0.',
      { cause },
    )
  }

  const { bin } = decode(
    'cf/package.json',
    readFileSync(manifest, 'utf8'),
    manifestSchema,
  )

  return new Cf(
    root,
    path.resolve(
      path.dirname(manifest),
      typeof bin === 'string' ? bin : bin.cf,
    ),
  )
}

function decode<T>(command: string, source: string, schema: z.ZodType<T>): T {
  const result = schema.safeParse(json(source))

  if (result.success) return result.data

  throw new Error(`${command} returned an unexpected response.`)
}

function json(source: string): unknown {
  try {
    return JSON.parse(source)
  } catch {
    return undefined
  }
}
