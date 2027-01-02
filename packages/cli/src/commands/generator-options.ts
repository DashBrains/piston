import { parseArgs } from 'node:util'
import { type ModelOptions } from '../generators/model.js'
import { type WriteOptions } from '../generators/writer.js'

interface GeneratorArgs {
  readonly name: string
  readonly rest: readonly string[]
  readonly values: WriteOptions & {
    readonly status: string | undefined
    readonly object: string | undefined
    readonly 'no-migration': boolean
    readonly 'force-plural': boolean
  }
}

export function fixedModelOptions(
  args: string[],
  kind?: 'auth',
): (ModelOptions & { readonly 'sign-up'?: boolean | undefined }) | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: {
        force: { type: 'boolean', short: 'f' },
        skip: { type: 'boolean', short: 's' },
        'dry-run': { type: 'boolean' },
        'no-migration': { type: 'boolean' },
        ...(kind === 'auth' && { 'sign-up': { type: 'boolean' as const } }),
      },
      allowPositionals: true,
    })

    if (positionals.length === 0 && !(values.force && values.skip)) {
      return { ...values, 'sign-up': values['sign-up'] === true }
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)
  }

  return undefined
}

export function generatorArgs(
  args: string[],
  kind:
    | 'model'
    | 'error'
    | 'form'
    | 'controller'
    | 'job'
    | 'object'
    | 'channel'
    | 'policy',
): GeneratorArgs | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: {
        force: { type: 'boolean', short: 'f' },
        skip: { type: 'boolean', short: 's' },
        'dry-run': { type: 'boolean' },
        ...(kind === 'model' && {
          'no-migration': { type: 'boolean' as const },
          'force-plural': { type: 'boolean' as const },
        }),
        ...(kind === 'error' && { status: { type: 'string' as const } }),
        ...(kind === 'channel' && { object: { type: 'string' as const } }),
      },
      allowPositionals: true,
    })

    const [name, ...rest] = positionals

    if (name === undefined || (values.force && values.skip)) return undefined

    return {
      name,
      rest,
      values: {
        ...values,
        status: typeof values.status === 'string' ? values.status : undefined,
        object: typeof values.object === 'string' ? values.object : undefined,
        'no-migration': values['no-migration'] === true,
        'force-plural': values['force-plural'] === true,
      },
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
