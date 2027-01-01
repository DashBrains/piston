import { parseArgs } from 'node:util'
import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'

export const dbSeed: Command = {
  name: 'db seed',
  usage: [
    [
      '[environment] [--yes]',
      'Run db/seeds.ts against the local or a deployed database',
    ],
  ],
  requires: databasePackage,
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      if (options.environment !== undefined) {
        const { seedDeployedDatabase } =
          await import('../deploy/seed-database.js')

        await seedDeployedDatabase(root, options.environment, options.yes)

        return
      }

      const { seed } = await import('../database/seed.js')
      await seed(root)
    }
  },
}

function readOptions(
  args: string[],
):
  | { readonly environment: string | undefined; readonly yes: boolean }
  | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: { yes: { type: 'boolean', default: false } },
      allowPositionals: true,
    })

    if (positionals.length > 1) return undefined

    const environment = positionals[0]

    if (values.yes && environment === undefined) {
      process.stderr.write('--yes needs an environment.\n')

      return undefined
    }

    return { environment, yes: values.yes }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
