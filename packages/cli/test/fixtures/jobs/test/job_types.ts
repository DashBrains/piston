import { env } from 'cloudflare:workers'

async function jobTypes(): Promise<void> {
  const producer: Queue = env.JOBS
  const failures: Queue = env.FAILED_JOBS
  void [producer, failures]

  await WriteJob.later({ id: 1 })
  await WriteJob.laterIn('10 minutes', { id: 1 })
  await WriteJob.laterAll([{ id: 1 }])
  await WriteJob.now({ id: 1 })
  await enqueueJob({ job: 'WriteJob', args: { id: 1 } })

  const failure: JobFailure = {
    messageId: 'msg-1',
    job: 'WriteJob',
    args: { id: 1 },
    error: { name: 'Error', message: 'failed', stack: null },
    attempts: 1,
    failedAt: new Date(),
  }

  void failure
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
  // @ts-expect-error A configured producer still requires a job message.
  await env.JOBS.send({ job: 'WriteJob' })
  // @ts-expect-error A configured failed producer still requires a failure message.
  await env.FAILED_JOBS.send({ job: 'WriteJob', args: { id: 1 } })
}

void jobTypes
