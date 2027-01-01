import { randomUUID } from 'node:crypto'
import { statSync } from 'node:fs'
import path from 'node:path'
import { applicationPackages, jobsPackage } from '../application-packages.js'
import { classesFile, loadedClassesFile } from '../autoload/generated-files.js'
import {
  type LocalWorker,
  formatWorkerError,
  recordedJobsModule,
  renderCaptureError,
  startLocalWorker,
} from '../local-worker.js'
import { pendingMigrations } from '../migrations/pending.js'
import { type DeployedSeedTarget } from './deployed-seed-config.js'

export const seedFile = 'db/seeds.ts'
export const seedEndpoint = '/__piston_seed__'
const seedEntry = '.piston/seed-worker.js'

type SeedResponse =
  | { readonly status: 'ok' }
  | {
      readonly status: 'error'
      readonly message: string
      readonly stack?: string | undefined
    }

/** Checks whether the application has a `db/seeds.ts` file. */
export function hasSeedFile(root: string): boolean {
  return (
    statSync(path.join(root, seedFile), { throwIfNoEntry: false })?.isFile() ===
    true
  )
}

/** Runs `db/seeds.ts` against the local database inside the Workers runtime. */
export async function seed(root: string): Promise<void> {
  if (!hasSeedFile(root)) {
    process.stdout.write(`No ${seedFile} file.\n`)

    return
  }

  const pending = await pendingMigrations(root)

  if (pending.length > 0) {
    const noun = pending.length === 1 ? 'migration' : 'migrations'

    throw new Error(
      `${pending.length} pending ${noun}. Run piston db migrate first.`,
    )
  }

  await runSeeds(root)
  process.stdout.write(`Seeded database from ${seedFile}.\n`)
}

/** Starts the ephemeral workerd server that runs `db/seeds.ts` once. */
export function startSeedServer(
  root: string,
  target?: DeployedSeedTarget,
  remoteBindings = true,
): Promise<LocalWorker> {
  const withJobs =
    target === undefined && applicationPackages(root).has(jobsPackage)

  return startLocalWorker(root, {
    entry: seedEntry,
    cacheName: target === undefined ? 'piston-seeds' : 'piston-deployed-seeds',
    render: (loadRoutes) =>
      renderSeedWorker(`/${seedFile}`, withJobs, loadRoutes),
    warmup: [`/${seedFile}`],
    ...(target !== undefined && {
      deployedSeed: {
        ...target,
        name: `piston-seed-${randomUUID()}`,
        remoteBindings,
      },
    }),
  })
}

/** Executes `db/seeds.ts` in workerd without checking for migrations. */
export async function runSeeds(
  root: string,
  target?: DeployedSeedTarget,
  start = startSeedServer,
): Promise<void> {
  const { url, resolvedRoot, close } = await start(root, target)

  try {
    const response = await fetch(new URL(seedEndpoint, url), {
      method: 'POST',
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(formatWorkerError(text, undefined, resolvedRoot))
    }

    const result = (await response.json()) as SeedResponse

    if (result.status === 'error') {
      throw new Error(
        formatWorkerError(result.message, result.stack, resolvedRoot),
      )
    }
  } finally {
    await close()
  }
}

/** Runs `db/seeds.ts` once on `POST /__piston_seed__` and runs enqueued jobs. */
function renderSeedWorker(
  seedPath: string,
  withJobs: boolean,
  loadRoutes: string,
): string {
  const imports = [
    `import ${JSON.stringify(`/${classesFile}`)}`,
    ...(withJobs
      ? [
          `import { runQueuedJob } from '@pistonjs/jobs/worker'`,
          `import * as classes from ${JSON.stringify(`/${loadedClassesFile}`)}`,
          `import { runJobs, withRecordedJobs } from ${JSON.stringify(recordedJobsModule)}`,
        ]
      : []),
  ]

  const runBody = withJobs
    ? [
        '      await withRecordedJobs(async () => {',
        `        await import(${JSON.stringify(seedPath)})`,
        '        await runJobs()',
        '      }, (message) => runQueuedJob(classes, message))',
      ]
    : [`      await import(${JSON.stringify(seedPath)})`]

  return [
    ...imports,
    renderCaptureError(loadRoutes),
    'let ran = false',
    'export default {',
    '  async fetch(request) {',
    '    const { pathname } = new URL(request.url)',
    `    if (pathname !== ${JSON.stringify(seedEndpoint)}) {`,
    "      return new Response('Not found.', { status: 404 })",
    '    }',
    "    if (request.method !== 'POST') {",
    "      return new Response('Method not allowed.', {",
    '        status: 405,',
    "        headers: { Allow: 'POST' },",
    '      })',
    '    }',
    '    if (ran) {',
    "      return new Response('Seeds already ran.', { status: 409 })",
    '    }',
    '    ran = true',
    '    const outcome = await captureError(async () => {',
    ...runBody,
    '    })',
    '    return Response.json(outcome)',
    '  },',
    '}',
    '',
  ].join('\n')
}
