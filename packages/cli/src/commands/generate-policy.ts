import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generatePolicy: Command = {
  name: 'generate policy',
  usage: [
    ['<model> [--force | --skip] [--dry-run]', 'Write a policy class and test'],
  ],
  read(args) {
    const options = generatorArgs(args, 'policy')

    if (options === undefined || options.rest.length > 0) return undefined

    return async (root) => {
      const { generatePolicyFiles } = await import('../generators/index.js')

      await generatePolicyFiles(root, options.name, options.values)
    }
  },
}
