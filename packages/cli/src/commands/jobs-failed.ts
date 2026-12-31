import { parseArgs } from 'node:util'
import { databasePackage, jobsPackage } from '../application-packages.js'
import { type Command } from './command.js'

export const jobsFailed: Command = {
  name: 'jobs failed',
  usage: [['[--json]', 'List local failed job records']],
  requires: [databasePackage, jobsPackage],
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { listFailedJobs } = await import('../jobs/index.js')
      await listFailedJobs(root, options)
    }
  },
}

function readOptions(args: string[]): { json: boolean } | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: { json: { type: 'boolean', default: false } },
      allowPositionals: true,
    })

    if (positionals.length > 0) return undefined

    return { json: values.json }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
