import { databasePackage, jobsPackage } from '../application-packages.js'
import { type Command } from './command.js'
import { fixedModelOptions } from './generator-options.js'

export const generateFailedJobs: Command = {
  name: 'generate failed-jobs',
  usage: [
    [
      '[--no-migration] [--force | --skip] [--dry-run]',
      'Write a FailedJob model, test, factory and migration',
    ],
  ],
  requires: [databasePackage, jobsPackage],
  read(args) {
    const options = fixedModelOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { generateFailedJobFiles } = await import('../generators/index.js')
      await generateFailedJobFiles(root, options)
    }
  },
}
