import { parseArgs } from 'node:util'
import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'

export const generateMigration: Command = {
  name: 'generate migration',
  usage: [
    ['[name]', 'Write a migration for what changed in the models'],
    ['<name> --empty [--object <name>]', 'Write a blank migration to fill in'],
  ],
  requires: databasePackage,
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { writeChanges } = await import('../migrations/generate.js')
      await writeChanges(root, options)
    }
  },
}

function readOptions(args: string[]):
  | {
      readonly name: string | undefined
      readonly empty: boolean
      readonly object: string | undefined
    }
  | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: {
        empty: { type: 'boolean', default: false },
        object: { type: 'string' },
      },
      allowPositionals: true,
    })

    if (positionals.length > 1) return undefined

    return { name: positionals[0], empty: values.empty, object: values.object }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
