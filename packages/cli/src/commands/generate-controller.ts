import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateController: Command = {
  name: 'generate controller',
  usage: [['<name> [action ...]', 'Write a controller, tests and routes']],
  read(args) {
    const options = generatorArgs(args, 'controller')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateControllerFiles } = await import('../generators/index.js')

      await generateControllerFiles(
        root,
        options.name,
        options.rest,
        options.values,
      )
    }
  },
}
