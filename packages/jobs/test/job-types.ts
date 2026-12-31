import * as z from 'zod'
import { Job, type JobFailure, enqueueJob, schedule } from '../src/index.js'

class CleanJob extends Job {}

class DateJob extends Job.args({ value: z.date() }) {}

class ParseJob extends Job.args(
  z.object({
    value: z.string().transform(Number),
  }),
) {
  override perform(): void {
    const parsed: number = this.args.value
    void parsed
  }
}

class NestedJob extends Job.args({
  nested: z.object({ date: z.date() }).array(),
}) {}

abstract class BaseJob extends Job {
  abstract override perform(): Promise<void>
}

class ListJob extends BaseJob.args({
  names: z.array(z.string().optional()),
  extra: z.unknown(),
  when: z.union([z.string(), z.date()]).optional(),
}) {
  override async perform(): Promise<void> {}
}

async function jobTypes(): Promise<void> {
  await CleanJob.later()
  await CleanJob.laterIn('1 second')
  await CleanJob.laterAll([undefined, undefined])
  await DateJob.now({ value: new Date() })
  await ParseJob.later({ value: '1' })
  await enqueueJob({ job: 'ParseJob', args: { value: '1' } })

  const failure: JobFailure = {
    messageId: 'msg-1',
    job: 'ParseJob',
    args: { value: '1' },
    error: { name: 'Error', message: 'failed', stack: null },
    attempts: 6,
    failedAt: new Date(),
  }

  void failure

  await ListJob.later({ names: ['a'], extra: undefined, when: undefined })
  // @ts-expect-error JSON turns undefined in an array into null.
  await ListJob.later({ names: [undefined], extra: 1 })
  // @ts-expect-error Only the string half of the union can be queued.
  await ListJob.later({ names: [], extra: 1, when: new Date() })

  // @ts-expect-error Dates can run locally but cannot go over the queue.
  await DateJob.later({ value: new Date() })
  // @ts-expect-error Dates are rejected even inside an array of objects.
  await NestedJob.laterAll([{ nested: [{ date: new Date() }] }])
  // @ts-expect-error The queued input is a string.
  await ParseJob.later({ value: 1 })
  // @ts-expect-error A schema can only be set once.
  ParseJob.args({})
}

void jobTypes

function scheduleTypes(): void {
  schedule((every) => {
    every.minutes(15).run(CleanJob)
    every.day({ at: '23:59' }).run(ParseJob, { value: '1' })
    // @ts-expect-error The time requires two digits for each field.
    every.day({ at: '6:00' }).run(CleanJob)
    // @ts-expect-error ParseJob needs arguments.
    every.hours(6).run(ParseJob)
    // @ts-expect-error The queued input is a string.
    every.hours(6).run(ParseJob, { value: 1 })
    // @ts-expect-error CleanJob has no arguments.
    every.hours(6).run(CleanJob, {})
    // @ts-expect-error Date does not round-trip through JSON.
    every.hours(6).run(NestedJob, { nested: [{ date: new Date() }] })
  })
}

void scheduleTypes
