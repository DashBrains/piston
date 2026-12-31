import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'

export const dbMigrate: Command = {
  name: 'db migrate',
  usage: [['', 'Apply pending migrations to the local database']],
  requires: databasePackage,
  read(args) {
    if (args.length > 0) return undefined

    return async (root) => {
      const { migrate } = await import('../migrations/migrate.js')
      await migrate(root)
    }
  },
}
