import { parseArgs } from 'node:util'
import { databasePackage, jobsPackage } from '../application-packages.js'
import { type FailedJobOptions } from '../generators/failed-jobs.js'
import { type Command } from './command.js'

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
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { generateFailedJobFiles } = await import('../generators/index.js')
      await generateFailedJobFiles(root, options)
    }
  },
}

function readOptions(args: string[]): FailedJobOptions | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: {
        force: { type: 'boolean', short: 'f' },
        skip: { type: 'boolean', short: 's' },
        'dry-run': { type: 'boolean' },
        'no-migration': { type: 'boolean' },
      },
      allowPositionals: true,
    })

    if (positionals.length > 0 || (values.force && values.skip)) {
      return undefined
    }

    return {
      ...values,
      'no-migration': values['no-migration'] === true,
    }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
