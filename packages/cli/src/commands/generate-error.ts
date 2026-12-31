import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateError: Command = {
  name: 'generate error',
  usage: [['<name> [--status <code>]', 'Write an application error and test']],
  read(args) {
    const options = generatorArgs(args, 'error')

    if (options === undefined || options.rest.length > 0) return undefined

    return async (root) => {
      const { generateErrorFiles } = await import('../generators/index.js')

      await generateErrorFiles(
        root,
        options.name,
        options.values.status,
        options.values,
      )
    }
  },
}
