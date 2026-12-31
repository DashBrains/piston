import { env } from 'cloudflare:workers'

async function jobTypes(): Promise<void> {
  const producer: Queue = env.JOBS
  const failures: Queue = env.FAILED_JOBS
  void [producer, failures]

  await WriteJob.later({ id: 1 })
  await WriteJob.laterIn('10 minutes', { id: 1 })
  await WriteJob.laterAll([{ id: 1 }])
  await WriteJob.now({ id: 1 })
  await LoopJob.later()
  assertEnqueued(WriteJob, { id: 1 })
  assertEnqueued(WriteJob)
  assertNotEnqueued(LoopJob)

  // @ts-expect-error WriteJob requires arguments.
  await WriteJob.later()
  // @ts-expect-error id is a number.
  await WriteJob.later({ id: '1' })
  // @ts-expect-error delay takes a whole number.
  await WriteJob.laterIn('1.5 minutes', { id: 1 })
  // @ts-expect-error LoopJob has no arguments.
  await LoopJob.later({})
  // @ts-expect-error args are checked even with a matching class name.
  assertNotEnqueued(WriteJob, { id: '1' })
  // @ts-expect-error LoopJob has no arguments.
  assertEnqueued(LoopJob, {})
}

void jobTypes
