import { objectsPackage } from '../application-packages.js'
import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateObject: Command = {
  name: 'generate object',
  usage: [['<name> [method ...]', 'Write a Durable Object class and test']],
  requires: objectsPackage,
  read(args) {
    const options = generatorArgs(args, 'object')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateObjectFiles } = await import('../generators/index.js')

      await generateObjectFiles(
        root,
        options.name,
        options.rest,
        options.values,
      )
    }
  },
}
