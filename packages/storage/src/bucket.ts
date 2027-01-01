import { env } from 'cloudflare:workers'

/** Returns the application's R2 bucket, as Cloudflare gives it. */
export function bucket(): R2Bucket {
  const { BUCKET } = env as { BUCKET?: R2Bucket }

  if (BUCKET === undefined) {
    throw new Error(
      'This Worker has no R2 bucket named BUCKET. Add piston() to vite.config.ts, or pistonTest() to vitest.config.ts.',
    )
  }

  return BUCKET
}
