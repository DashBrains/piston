import type * as Jobs from '../job.js'
import { type Json, jsonRoundTrip } from '../json.js'
import {
  type DailyTime,
  checkedCron,
  cronKey,
  everyDay,
  everyHours,
  everyMinutes,
} from './cron.js'

export { cronKey } from './cron.js'

/** The jobs that one cron trigger enqueues. */
export interface ScheduleGroup {
  readonly cron: string
  readonly jobs: readonly { readonly job: Jobs.JobClass; readonly args: Json }[]
}

interface Run {
  run<J extends Jobs.JobClass>(
    job: J,
    ...args: Jobs.EnqueueArgs<NoInfer<J>>
  ): void
}

interface Every {
  minutes(interval: number): Run
  hours(interval: number): Run
  day(options: { readonly at: DailyTime }): Run
  cron(expression: string): Run
}

/**
 * Defines jobs to enqueue at recurring UTC times. The build runs this too, with
 * an empty class for each job, so it reads nothing but the name of a job.
 */
export function schedule(
  draw: (every: Every) => void,
): readonly ScheduleGroup[] {
  const definitions = new Set<string>()

  const groups = new Map<
    string,
    { cron: string; jobs: { job: Jobs.JobClass; args: Json }[] }
  >()

  function at(cron: string): Run {
    return {
      run(job, ...args) {
        const key = cronKey(cron)
        const encoded = jsonRoundTrip(args.length === 0 ? {} : args[0])

        if (encoded === undefined) {
          throw new TypeError(
            `${job.name} arguments must round-trip through JSON.`,
          )
        }

        const json: Json = JSON.parse(encoded)
        const definition = JSON.stringify([key, job.name, json], sortJsonKeys)

        if (definitions.has(definition)) {
          throw new Error(
            `${job.name} is scheduled twice with the same arguments at ${cron}.`,
          )
        }

        definitions.add(definition)

        const group = groups.get(key) ?? { cron, jobs: [] }
        group.jobs.push({ job, args: json })
        groups.set(key, group)
      },
    }
  }

  draw({
    minutes: (interval) => at(everyMinutes(interval)),
    hours: (interval) => at(everyHours(interval)),
    day: ({ at: time }) => at(everyDay(time)),
    cron: (expression) => at(checkedCron(expression)),
  })

  return [...groups.values()]
}

function sortJsonKeys(_key: string, value: Json): Json {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value
  }

  return Object.fromEntries(
    Object.entries(value).sort(([a], [b]) => {
      if (a < b) return -1

      return a === b ? 0 : 1
    }),
  )
}
