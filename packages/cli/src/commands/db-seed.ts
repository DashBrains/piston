import { type Command } from './command.js'

export const dbSeed: Command = {
  name: 'db seed',
  usage: [['', 'Run db/seeds.ts against the local database']],
  needsDatabase: true,
  read(args) {
    if (args.length > 0) return undefined

    return async (root) => {
      const { seed } = await import('../database/seed.js')
      await seed(root)
    }
  },
}
