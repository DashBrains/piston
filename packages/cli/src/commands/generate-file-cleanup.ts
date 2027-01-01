import { parseArgs } from 'node:util'
import {
  databasePackage,
  jobsPackage,
  storagePackage,
} from '../application-packages.js'
import { type WriteOptions } from '../generators/writer.js'
import { type Command } from './command.js'

export const generateFileCleanup: Command = {
  name: 'generate file-cleanup',
  usage: [
    [
      '[--force | --skip] [--dry-run]',
      'Write a daily job to remove unused files',
    ],
  ],
  requires: [databasePackage, jobsPackage, storagePackage],
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { generateFileCleanupFiles } =
        await import('../generators/index.js')

      await generateFileCleanupFiles(root, options)
    }
  },
}

function readOptions(args: string[]): WriteOptions | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: {
        force: { type: 'boolean', short: 'f' },
        skip: { type: 'boolean', short: 's' },
        'dry-run': { type: 'boolean' },
      },
      allowPositionals: true,
    })

    if (positionals.length > 0 || (values.force && values.skip)) {
      return undefined
    }

    return values
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
