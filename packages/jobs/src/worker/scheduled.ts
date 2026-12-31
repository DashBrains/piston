import { type JobClass, sendJob } from '../job.js'
import { type ScheduleGroup, cronKey } from '../schedule/index.js'

export function createScheduleHandler(
  schedule: readonly ScheduleGroup<JobClass>[],
): (controller: Pick<ScheduledController, 'cron'>) => Promise<void> {
  const byCron = new Map(
    schedule.map((group) => [cronKey(group.cron), group.jobs]),
  )

  return async ({ cron }) => {
    const jobs = byCron.get(cronKey(cron))

    if (jobs === undefined) {
      // eslint-disable-next-line no-console -- This line explains unmatched Worker invocations.
      console.warn(
        `No jobs in config/schedule.ts match cron ${JSON.stringify(cron)}.`,
      )

      return
    }

    const results = await Promise.allSettled(
      jobs.map(({ job, args }) => sendJob(job, args)),
    )

    const errors = results.flatMap((result) =>
      result.status === 'rejected' ? [result.reason] : [],
    )

    if (errors.length === 1) throw errors[0]

    if (errors.length > 1) {
      throw new AggregateError(
        errors,
        `Could not enqueue ${errors.length} jobs for cron ${cron}.`,
      )
    }
  }
}
