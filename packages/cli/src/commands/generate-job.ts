import { jobsPackage } from '../application-packages.js'
import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateJob: Command = {
  name: 'generate job',
  usage: [['<name> [field ...]', 'Write a job class and test']],
  requires: jobsPackage,
  read(args) {
    const options = generatorArgs(args, 'job')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateJobFiles } = await import('../generators/index.js')
      await generateJobFiles(root, options.name, options.rest, options.values)
    }
  },
}
