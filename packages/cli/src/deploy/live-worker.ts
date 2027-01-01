import * as z from 'zod'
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

export type LiveWorker = z.infer<typeof versionSchema> & {
  readonly versionId: string
}

export async function liveWorker(
  cf: Cf,
  name: string,
): Promise<LiveWorker | undefined> {
  const version = await liveVersion(cf, name)

  if (version === undefined) return undefined

  const config = await cf.read(
    'workers versions get',
    [version, '--worker', name],
    versionSchema,
  )

  return { ...config, versionId: version }
}

export async function liveVersion(
  cf: Cf,
  name: string,
): Promise<string | undefined> {
  try {
    const {
      deployments: [latest],
    } = await cf.read(
      'workers deployments list',
      ['--worker', name],
      deploymentsSchema,
    )

    if (latest === undefined) return undefined

    const serving = latest.versions.filter(({ percentage }) => percentage > 0)
    const [version] = serving

    if (version === undefined || serving.length > 1) {
      throw new Error(
        `${name} splits traffic across Worker versions. Finish the traffic split before deploying.`,
      )
    }

    return version.version_id
  } catch (cause) {
    if (cause instanceof CfError && cause.codes.includes(10007))
      return undefined

    throw cause
  }
}
