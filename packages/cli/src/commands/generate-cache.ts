import { databasePackage, storagePackage } from '../application-packages.js'
import { type Command } from './command.js'
import { fixedModelOptions } from './generator-options.js'

export const generateCache: Command = {
  name: 'generate cache',
  usage: [
    [
      '[--no-migration] [--force | --skip] [--dry-run]',
      'Write a CachedValue model, test and migration',
    ],
  ],
  requires: [storagePackage, databasePackage],
  read(args) {
    const options = fixedModelOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { generateCacheFiles } = await import('../generators/index.js')
      await generateCacheFiles(root, options)
    }
  },
}
