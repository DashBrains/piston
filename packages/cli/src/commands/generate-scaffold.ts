import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateScaffold: Command = {
  name: 'generate scaffold',
  usage: [
    [
      '<name> [field ...] [--no-migration] [--force-plural]',
      'Write a model, controller and HTML views',
    ],
  ],
  requires: databasePackage,
  read(args) {
    const options = generatorArgs(args, 'model')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateScaffoldFiles } = await import('../generators/index.js')

      await generateScaffoldFiles(
        root,
        options.name,
        options.rest,
        options.values,
      )
    }
  },
}
