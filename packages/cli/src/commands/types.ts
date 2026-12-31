import { type Command } from './command.js'

export const types: Command = {
  name: 'types',
  usage: [['', 'Write the declarations that tsc needs for autoloaded names']],
  read(args) {
    if (args.length > 0) return undefined

    return async (root) => {
      const { writeTypes } = await import('../autoload/index.js')
      await writeTypes(root)
    }
  },
}
