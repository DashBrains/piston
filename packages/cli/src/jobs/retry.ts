import { findAppClasses } from '../autoload/app-classes.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import {
  formatWorkerError,
  recordedJobsModule,
  renderCaptureError,
  startLocalWorker,
} from '../local-worker.js'
import { pendingMigrations } from '../migrations/pending.js'

const retryEntry = '.piston/retry-worker.js'
const retryEndpoint = '/__piston_retry_jobs__'

export type RetryTarget =
  | { readonly all: true }
  | { readonly all: false; readonly ids: readonly number[] }

type JobRetryOutcome =
  | { readonly id: number; readonly job: string; readonly status: 'ok' }
  | {
      readonly id: number
      readonly job: string
      readonly status: 'error'
      readonly message: string
      readonly stack?: string | undefined
    }

type RetryResponse =
  | { readonly status: 'ok'; readonly results: readonly JobRetryOutcome[] }
  | { readonly status: 'missing'; readonly ids: readonly number[] }
  | {
      readonly status: 'error'
      readonly message: string
      readonly stack?: string | undefined
    }

/** Runs local failed jobs in workerd and removes records that succeed. */
export async function retryFailedJobs(
  root: string,
  target: RetryTarget,
): Promise<number> {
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

  try {
    const response = await fetch(new URL(retryEndpoint, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(target),
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(formatWorkerError(text, undefined, resolvedRoot))
    }

    const body = (await response.json()) as RetryResponse

    if (body.status === 'missing') {
      const list = body.ids.join(', ')

      const message =
        body.ids.length === 1
          ? `Failed job ${list} was not found.`
          : `Failed jobs ${list} were not found.`

      throw new Error(message)
    }

    if (body.status === 'error') {
      throw new Error(formatWorkerError(body.message, body.stack, resolvedRoot))
    }

    if (body.results.length === 0) {
      process.stdout.write('No failed jobs.\n')

      return 0
    }

    let failed = false

    for (const outcome of body.results) {
      if (outcome.status === 'ok') {
        process.stdout.write(`Retried #${outcome.id} (${outcome.job}).\n`)
        continue
      }

      failed = true

      const detail = formatWorkerError(
        outcome.message,
        outcome.stack,
        resolvedRoot,
      )

      process.stderr.write(
        `Failed #${outcome.id} (${outcome.job}): ${detail}\n`,
      )
    }

    return failed ? 1 : 0
  } finally {
    await close()
  }
}

function renderRetryWorker(): string {
  return [
    `import ${JSON.stringify(`/${classesFile}`)}`,
    `import { enqueueJob } from '@pistonjs/jobs'`,
    `import { runQueuedJob } from '@pistonjs/jobs/worker'`,
    `import * as classes from ${JSON.stringify(`/${loadedClassesFile}`)}`,
    `import { runJobs, withRecordedJobs } from ${JSON.stringify(recordedJobsModule)}`,
    renderCaptureError(),
    'export default {',
    '  async fetch(request) {',
    '    const { pathname } = new URL(request.url)',
    `    if (pathname !== ${JSON.stringify(retryEndpoint)}) {`,
    "      return new Response('Not found.', { status: 404 })",
    '    }',
    "    if (request.method !== 'POST') {",
    "      return new Response('Method not allowed.', {",
    '        status: 405,',
    "        headers: { Allow: 'POST' },",
    '      })',
    '    }',
    '    let payload',
    '    try {',
    '      payload = await request.json()',
    '    } catch (error) {',
    '      const message = error instanceof Error ? error.message : String(error)',
    "      return Response.json({ status: 'error', message })",
    '    }',
    '    const FailedJob = classes.FailedJob',
    '    if (typeof FailedJob !== "function") {',
    "      return Response.json({ status: 'error', message: 'No FailedJob class is loaded.' })",
    '    }',
    '    let records',
    '    const load = await captureError(async () => {',
    '      if (payload.all) {',
    "        records = await FailedJob.order('id')",
    '      } else {',
    '        const found = []',
    '        const missing = []',
    '        for (const id of payload.ids) {',
    '          const record = await FailedJob.where({ id }).first()',
    '          if (record === null) missing.push(id)',
    '          else found.push(record)',
    '        }',
    '        if (missing.length > 0) {',
    '          records = { missing }',
    '        } else {',
    '          records = found',
    '        }',
    '      }',
    '    })',
    "    if (load.status === 'error') return Response.json(load)",
    "    if (!Array.isArray(records)) return Response.json({ status: 'missing', ids: records.missing })",
    '    const results = []',
    '    for (const record of records) {',
    '      const outcome = await captureError(async () => {',
    '        await withRecordedJobs(async () => {',
    '          await enqueueJob({ job: record.job, args: JSON.parse(record.args) })',
    '          await runJobs()',
    '        }, (message) => runQueuedJob(classes, message))',
    '        await record.destroy()',
    '      })',
    '      results.push({ id: record.id, job: record.job, ...outcome })',
    '    }',
    "    return Response.json({ status: 'ok', results })",
    '  },',
    '}',
    '',
  ].join('\n')
}
