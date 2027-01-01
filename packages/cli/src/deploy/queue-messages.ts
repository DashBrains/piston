import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
// eslint-disable-next-line import-x/consistent-type-specifier-style -- Node cannot load the Worker module emitted for an inline type specifier.
import type { JobMessage } from '@pistonjs/jobs/worker'
import { type Cf } from './cf.js'

/** Sends one batch, which Cloudflare limits to 100 messages and 256 KB. */
export async function sendJobs(
  cf: Cf,
  queueId: string,
  jobs: readonly JobMessage[],
): Promise<void> {
  // Other users can read a command's arguments, and jobs can hold private data.
  const folder = await mkdtemp(path.join(tmpdir(), 'piston-jobs-'))
  const file = path.join(folder, 'messages.json')

  try {
    await writeFile(
      file,
      JSON.stringify(jobs.map((body) => ({ body, content_type: 'json' }))),
    )

    await cf.run('queues messages bulk-push', [
      '--queue-id',
      queueId,
      '--messages:file',
      file,
    ])
  } finally {
    await rm(folder, { recursive: true })
  }
}
