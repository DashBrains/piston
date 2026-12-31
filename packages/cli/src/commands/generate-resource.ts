import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateResource: Command = {
  name: 'generate resource',
  usage: [
    [
      '<name> [field ...] [--no-migration] [--force-plural]',
      'Write a model and JSON controller',
    ],
  ],
  requires: databasePackage,
  read(args) {
    const options = generatorArgs(args, 'model')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateResourceFiles } = await import('../generators/index.js')

      await generateResourceFiles(
        root,
        options.name,
        options.rest,
        options.values,
      )
    }
  },
}
