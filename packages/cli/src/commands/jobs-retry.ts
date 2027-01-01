import { parseArgs } from 'node:util'
import { databasePackage, jobsPackage } from '../application-packages.js'
import { type RetryTarget } from '../jobs/index.js'
import { type Command } from './command.js'

const idPattern = /^[1-9]\d*$/

export const jobsRetry: Command = {
  name: 'jobs retry',
  usage: [
    ['[environment] <id ...>', 'Run local or deployed failed jobs by id'],
    ['[environment] --all', 'Run all local or deployed failed jobs'],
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

    // Ids are numbers, so another first word names the environment.
    const named =
      positionals[0] !== undefined && !idPattern.test(positionals[0])

    const environment = named ? positionals[0] : undefined
    const rawIds = named ? positionals.slice(1) : positionals

    if (values.all) {
      return rawIds.length === 0 ? { all: true, environment } : undefined
    }

    if (rawIds.length === 0) return undefined

    const ids: number[] = []
    const seen = new Set<number>()

    for (const raw of rawIds) {
      if (!idPattern.test(raw)) {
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

    return { all: false, ids, environment }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
