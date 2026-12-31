import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateForm: Command = {
  name: 'generate form',
  usage: [['<name> [field ...]', 'Write a form class and test']],
  read(args) {
    const options = generatorArgs(args, 'form')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateFormFiles } = await import('../generators/index.js')
      await generateFormFiles(root, options.name, options.rest, options.values)
    }
  },
}
