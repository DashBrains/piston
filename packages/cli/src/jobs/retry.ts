import { findAppClasses } from '../autoload/app-classes.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import {
  formatWorkerError,
  recordedJobsModule,
  renderCaptureError,
  startLocalWorker,
} from '../local-worker.js'
import { pendingMigrations } from '../migrations/pending.js'
import { jobsNotFound } from './format.js'
import { retryRemoteFailedJobs } from './remote.js'

const retryEntry = '.piston/retry-worker.js'
const selectEndpoint = '/__piston_retry_jobs__/select'
const runEndpoint = '/__piston_retry_jobs__/run'

export type RetryTarget = { readonly environment?: string | undefined } & (
  | { readonly all: true }
  | { readonly all: false; readonly ids: readonly number[] }
)

interface Selected {
  readonly id: number
  readonly job: string
}

interface WorkerError {
  readonly status: 'error'
  readonly message: string
  readonly stack?: string | undefined
}

type SelectResponse =
  | { readonly status: 'ok'; readonly records: readonly Selected[] }
  | { readonly status: 'missing'; readonly ids: readonly number[] }
  | WorkerError

type RunResponse = { readonly status: 'ok' } | WorkerError

/** Runs local failed jobs in workerd, or sends deployed ones to their queue. */
export async function retryFailedJobs(
  root: string,
  target: RetryTarget,
): Promise<number> {
  if (target.environment !== undefined) {
    return retryRemoteFailedJobs(root, target.environment, target)
  }

  if (!findAppClasses(root).has('FailedJob')) {
    throw new Error(
      'FailedJob is not defined. Run piston generate failed-jobs and piston db migrate first.',
    )
  }

  const pending = await pendingMigrations(root)

  if (pending.length > 0) {
    const noun = pending.length === 1 ? 'migration' : 'migrations'

    throw new Error(
      `${pending.length} pending ${noun}. Run piston db migrate first.`,
    )
  }

  const { url, resolvedRoot, close } = await startLocalWorker(root, {
    entry: retryEntry,
    cacheName: 'piston-jobs',
    render: renderRetryWorker,
  })

  async function send<Body>(path: string, payload: unknown): Promise<Body> {
    const response = await fetch(new URL(path, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(formatWorkerError(text, undefined, resolvedRoot))
    }

    return (await response.json()) as Body
  }

  try {
    const selected = await send<SelectResponse>(selectEndpoint, target)

    if (selected.status === 'missing') throw jobsNotFound(selected.ids)

    if (selected.status === 'error') {
      const { message, stack } = selected
      throw new Error(formatWorkerError(message, stack, resolvedRoot))
    }

    if (selected.records.length === 0) {
      process.stdout.write('No failed jobs.\n')

      return 0
    }

    let failed = false

    // One request for each job, because fetch waits 5 minutes for an answer.
    for (const { id, job } of selected.records) {
      const outcome = await send<RunResponse>(runEndpoint, { id })

      if (outcome.status === 'ok') {
        process.stdout.write(`Retried #${id} (${job}).\n`)
        continue
      }

      failed = true

      const { message, stack } = outcome
      const detail = formatWorkerError(message, stack, resolvedRoot)
      process.stderr.write(`Failed #${id} (${job}): ${detail}\n`)
    }

    return failed ? 1 : 0
  } finally {
    await close()
  }
}

function renderRetryWorker(loadRoutes: string): string {
  return [
    `import ${JSON.stringify(`/${classesFile}`)}`,
    `import { enqueueJob } from '@pistonjs/jobs'`,
    `import { runQueuedJob } from '@pistonjs/jobs/worker'`,
    `import * as classes from ${JSON.stringify(`/${loadedClassesFile}`)}`,
    `import { runJobs, withRecordedJobs } from ${JSON.stringify(recordedJobsModule)}`,
    renderCaptureError(loadRoutes),
    'export default {',
    '  async fetch(request) {',
    '    const { pathname } = new URL(request.url)',
    "    if (request.method !== 'POST') {",
    "      return new Response('Method not allowed.', { status: 405, headers: { Allow: 'POST' } })",
    '    }',
    '    const { FailedJob } = classes',
    `    if (pathname === ${JSON.stringify(selectEndpoint)}) {`,
    '      const target = await request.json()',
    '      const missing = []',
    '      let records = []',
    '      const loaded = await captureError(async () => {',
    '        if (target.all) {',
    "          records = await FailedJob.order('id')",
    '          return',
    '        }',
    '        for (const id of target.ids) {',
    '          const record = await FailedJob.where({ id }).first()',
    '          if (record === null) missing.push(id)',
    '          else records.push(record)',
    '        }',
    '      })',
    "      if (loaded.status === 'error') return Response.json(loaded)",
    "      if (missing.length > 0) return Response.json({ status: 'missing', ids: missing })",
    "      return Response.json({ status: 'ok', records: records.map(({ id, job }) => ({ id, job })) })",
    '    }',
    `    if (pathname === ${JSON.stringify(runEndpoint)}) {`,
    '      const { id } = await request.json()',
    '      return Response.json(await captureError(async () => {',
    '        const record = await FailedJob.find(id)',
    '        const object = typeof record.object === "string" ? JSON.parse(record.object) : null',
    '        await withRecordedJobs(async () => {',
    '          await enqueueJob({ job: record.job, args: JSON.parse(record.args), object })',
    '          await runJobs()',
    '        }, (message) => runQueuedJob(classes, message))',
    '        await record.destroy()',
    '      }))',
    '    }',
    "    return new Response('Not found.', { status: 404 })",
    '  },',
    '}',
    '',
  ].join('\n')
}
