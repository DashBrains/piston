import type * as Jobs from '../job.js'
import { type Json, jsonRoundTrip } from '../json.js'
import { type DailyTime, type ScheduleTime, cronFor, cronKey } from './cron.js'

export { cronKey, type ScheduleTime } from './cron.js'

interface JobName {
  readonly name: string
}

export interface ScheduleEntry<J extends JobName> {
  readonly time: ScheduleTime
  readonly job: J
  readonly args: unknown
}

export interface ScheduleGroup<J extends JobName> {
  readonly cron: string
  readonly jobs: readonly { readonly job: J; readonly args: Json }[]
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

/** Defines jobs to enqueue at recurring UTC times. */
export function schedule(
  draw: (every: Every) => void,
): readonly ScheduleGroup<Jobs.JobClass>[] {
  const entries: ScheduleEntry<Jobs.JobClass>[] = []

  function at(time: ScheduleTime): Run {
    return {
      run(job, ...args) {
        entries.push({ time, job, args: args.length === 0 ? {} : args[0] })
      },
    }
  }

  draw({
    minutes: (interval) => at({ kind: 'minutes', interval }),
    hours: (interval) => at({ kind: 'hours', interval }),
    day: ({ at: time }) => at({ kind: 'day', at: time }),
    cron: (expression) => at({ kind: 'cron', expression }),
  })

  return compileSchedule(entries)
}

/** Also runs at build time, where only the names of the jobs are known. */
export function compileSchedule<J extends JobName>(
  entries: readonly ScheduleEntry<J>[],
): readonly ScheduleGroup<J>[] {
  const groups = new Map<
    string,
    { cron: string; jobs: { job: J; args: Json }[] }
  >()

  const definitions = new Set<string>()

  for (const { time, job, args } of entries) {
    const cron = cronFor(time)
    const key = cronKey(cron)
    const encoded = jsonRoundTrip(args)

    if (encoded === undefined) {
      throw new TypeError(`${job.name} arguments must round-trip through JSON.`)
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
  }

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
