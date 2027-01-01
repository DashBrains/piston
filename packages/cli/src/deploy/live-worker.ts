import * as z from 'zod'
import { isSignedOut, signIn } from './account.js'
import { type Cf, CfError } from './cf.js'

const deploymentsSchema = z.object({
  deployments: z.array(
    z.object({
      versions: z
        .array(
          z.object({
            version_id: z.string().min(1),
            percentage: z.number(),
          }),
        )
        .min(1),
    }),
  ),
})

const versionSchema = z.object({
  bindings: z
    .array(
      z.object({
        name: z.string(),
        type: z.string(),
        text: z.string().nullish(),
        database_id: z.string().nullish(),
        id: z.string().nullish(),
        namespace_id: z.string().nullish(),
        bucket_name: z.string().nullish(),
        queue_name: z.string().nullish(),
        jurisdiction: z.string().nullish(),
      }),
    )
    .default([]),
  exports: z
    .record(
      z.string(),
      z.object({
        type: z.string(),
        state: z.string().optional(),
      }),
    )
    .optional(),
})

export type LiveBinding = z.infer<typeof versionSchema>['bindings'][number]

export type LiveWorker = z.infer<typeof versionSchema> & {
  readonly versionId: string
}

export async function liveWorker(
  cf: Cf,
  name: string,
): Promise<LiveWorker | undefined> {
  const version = await liveVersion(cf, name)

  if (version === undefined) return undefined

  return { ...(await readVersion(cf, name, version)), versionId: version }
}

/** Reads the live Worker, signing in once when authentication is missing. */
export async function readLiveWorker(
  cf: Cf,
  name: string,
): Promise<LiveWorker | undefined> {
  try {
    return await liveWorker(cf, name)
  } catch (cause) {
    if (!isSignedOut(cause)) throw cause

    await signIn(cf)

    return liveWorker(cf, name)
  }
}

/** A rollout can serve more than one version, each with its own bindings. */
export async function liveBindings(
  cf: Cf,
  name: string,
): Promise<LiveBinding[]> {
  const bindings: LiveBinding[] = []

  for (const version of await servingVersions(cf, name)) {
    bindings.push(...(await readVersion(cf, name, version)).bindings)
  }

  return bindings
}

export async function liveVersion(
  cf: Cf,
  name: string,
): Promise<string | undefined> {
  const [version, ...others] = await servingVersions(cf, name)

  if (others.length > 0) {
    throw new Error(
      `${name} splits traffic across Worker versions. Finish the traffic split first.`,
    )
  }

  return version
}

function readVersion(
  cf: Cf,
  name: string,
  version: string,
): Promise<z.infer<typeof versionSchema>> {
  return cf.read(
    'workers versions get',
    [version, '--worker', name],
    versionSchema,
  )
}

async function servingVersions(cf: Cf, name: string): Promise<string[]> {
  try {
    const {
      deployments: [latest],
    } = await cf.read(
      'workers deployments list',
      ['--worker', name],
      deploymentsSchema,
    )

    return (latest?.versions ?? [])
      .filter(({ percentage }) => percentage > 0)
      .map(({ version_id }) => version_id)
  } catch (cause) {
    if (cause instanceof CfError && cause.codes.includes(10007)) return []

    throw cause
  }
}
