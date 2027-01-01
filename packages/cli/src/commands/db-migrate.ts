import { parseArgs } from 'node:util'
import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'

export const dbMigrate: Command = {
  name: 'db migrate',
  usage: [
    [
      '[environment] [--allow-destructive]',
      'Apply pending migrations to the local or a deployed database',
    ],
  ],
  requires: databasePackage,
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      if (options.environment === undefined) {
        const { migrate } = await import('../migrations/migrate.js')
        await migrate(root)

        return
      }

      const { migrateDeployedDatabase } =
        await import('../deploy/migrate-database.js')

      await migrateDeployedDatabase(
        root,
        options.environment,
        options.allowDestructive,
      )
    }
  },
}

function readOptions(args: string[]):
  | {
      readonly environment: string | undefined
      readonly allowDestructive: boolean
    }
  | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: { 'allow-destructive': { type: 'boolean', default: false } },
      allowPositionals: true,
    })

    if (positionals.length > 1) return undefined

    const environment = positionals[0]
    const allowDestructive = values['allow-destructive']

    if (allowDestructive && environment === undefined) {
      process.stderr.write('--allow-destructive needs an environment.\n')

      return undefined
    }

    return { environment, allowDestructive }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
