import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'

export const dbReset: Command = {
  name: 'db reset',
  usage: [['', 'Empty, migrate and seed the local database']],
  requires: databasePackage,
  read(args) {
    if (args.length > 0) return undefined

    return async (root) => {
      const { reset } = await import('../database/reset.js')
      await reset(root)
    }
  },
}
