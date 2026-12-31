import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateModel: Command = {
  name: 'generate model',
  usage: [
    [
      '<name> [field ...] [--no-migration] [--force-plural]',
      'Write a model, test, factory and migration',
    ],
    [
      '<name> [--force | --skip] [--dry-run]',
      'Choose how to handle existing files',
    ],
  ],
  requires: databasePackage,
  read(args) {
    const options = generatorArgs(args, 'model')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateModelFiles } = await import('../generators/index.js')
      await generateModelFiles(root, options.name, options.rest, options.values)
    }
  },
}
