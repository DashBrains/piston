import { parseArgs } from 'node:util'
import { databasePackage, jobsPackage } from '../application-packages.js'
import { type RetryTarget } from '../jobs/index.js'
import { type Command } from './command.js'

export const jobsRetry: Command = {
  name: 'jobs retry',
  usage: [
    ['<id ...>', 'Run local failed jobs by id'],
    ['--all', 'Run all local failed jobs'],
  ],
  requires: [databasePackage, jobsPackage],
  read(args) {
    const target = readTarget(args)

    if (target === undefined) return undefined

    return async (root) => {
      const { retryFailedJobs } = await import('../jobs/index.js')

      return retryFailedJobs(root, target)
    }
  },
}

function readTarget(args: string[]): RetryTarget | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: { all: { type: 'boolean', default: false } },
      allowPositionals: true,
    })

    if (values.all) {
      return positionals.length === 0 ? { all: true } : undefined
    }

    if (positionals.length === 0) return undefined

    const ids: number[] = []
    const seen = new Set<number>()

    for (const raw of positionals) {
      if (!/^[1-9]\d*$/.test(raw)) {
        process.stderr.write(`${raw}: Expected a failed job id.\n`)

        return undefined
      }

      const id = Number(raw)

      if (!Number.isSafeInteger(id)) {
        process.stderr.write(`${raw}: Expected a failed job id.\n`)

        return undefined
      }

      if (!seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }

    return { all: false, ids }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
