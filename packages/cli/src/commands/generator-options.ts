import { parseArgs } from 'node:util'
import { type WriteOptions } from '../generators/writer.js'

interface GeneratorArgs {
  readonly name: string
  readonly rest: readonly string[]
  readonly values: WriteOptions & {
    readonly status: string | undefined
    readonly 'no-migration': boolean
  }
}

export function generatorArgs(
  args: string[],
  kind: 'model' | 'error' | 'form' | 'controller',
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
        }),
        ...(kind === 'error' && { status: { type: 'string' as const } }),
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
        'no-migration': values['no-migration'] === true,
      },
    }
  } catch {
    return undefined
  }
}
