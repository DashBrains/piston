import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'

export const dbSeed: Command = {
  name: 'db seed',
  usage: [['', 'Run db/seeds.ts against the local database']],
  requires: databasePackage,
  read(args) {
    if (args.length > 0) return undefined

    return async (root) => {
      const { seed } = await import('../database/seed.js')
      await seed(root)
    }
  },
}
