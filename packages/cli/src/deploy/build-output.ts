import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { createBuilder } from 'vite'
import * as z from 'zod'
import { readDefaultQueues } from '../vite/default-queues.js'

const outputDirectory = '.cloudflare/output/v1'

const bindingSchema = z.looseObject({
  type: z.string(),
  id: z.string().optional(),
  name: z.string().optional(),
  jurisdiction: z.string().optional(),
  namespace: z.string().optional(),
  streamId: z.string().optional(),
  worker: z.string().optional(),
  exportName: z.string().optional(),
})

const exportSchema = z.looseObject({
  type: z.string(),
  /** The name of a workflow, which is unique in an account. */
  name: z.string().optional(),
  state: z.string().optional(),
  renamedTo: z.string().optional(),
})

export const workerSchema = z.looseObject({
  name: z.string().min(1),
  domains: z
    .array(z.union([z.string(), z.looseObject({ hostname: z.string() })]))
    .optional(),
  env: z.record(z.string(), bindingSchema).default({}),
  exports: z.record(z.string(), exportSchema).optional(),
  triggers: z
    .array(
      z.looseObject({
        type: z.string(),
        name: z.string().optional(),
        deadLetterQueue: z.string().optional(),
        pattern: z.string().optional(),
        addresses: z.array(z.string()).optional(),
      }),
    )
    .optional(),
})

const rootSchema = z.looseObject({
  settings: z
    .looseObject({ accountId: z.string().min(1).optional() })
    .optional(),
})

export type BuildBinding = z.infer<typeof bindingSchema>

export interface BuildOutput {
  readonly worker: z.infer<typeof workerSchema>
  readonly account: string | undefined
  readonly defaultQueues: ReadonlySet<string>
  targetAccount(account: string): Promise<void>
  writeWorker(): Promise<void>
}

export async function buildOutput(
  root: string,
  mode: string,
): Promise<BuildOutput> {
  const builder = await createBuilder({ root, mode })
  await builder.buildApp()

  const configFile = `${outputDirectory}/workers/default/worker.config.json`
  const worker = await readConfig(root, configFile, workerSchema)
  const rootFile = `${outputDirectory}/config.json`
  const config = await readConfig(root, rootFile, rootSchema)

  return {
    worker,
    account: config.settings?.accountId,
    defaultQueues: readDefaultQueues(builder.config.plugins),
    async targetAccount(account) {
      const settings = config.settings

      if (settings?.accountId === undefined || settings.accountId === account)
        return

      // cf refuses to publish if the artifact and the selected account disagree.
      settings.accountId = account

      await writeFile(
        path.join(root, rootFile),
        `${JSON.stringify(config, null, 2)}\n`,
      )
    },
    async writeWorker() {
      await writeFile(
        path.join(root, configFile),
        `${JSON.stringify(worker, null, 2)}\n`,
      )
    },
  }
}

async function readConfig<T>(
  root: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T> {
  try {
    const raw: unknown = JSON.parse(
      await readFile(path.join(root, file), 'utf8'),
    )

    return schema.parse(raw)
  } catch (cause) {
    throw new Error(`The build did not produce a valid ${file}.`, { cause })
  }
}

const identifiers = new Map([
  ['dispatch-namespace', 'namespace'],
  ['flagship', 'id'],
])

/** These bindings would otherwise rely on cf's automatic provisioner. */
export function unconfiguredBindings({ worker }: BuildOutput): string[] {
  const missing: string[] = []

  for (const [name, binding] of Object.entries(worker.env)) {
    const field = identifiers.get(binding.type)

    if (field !== undefined && !binding[field]) {
      missing.push(
        `Set ${field} for ${name} (${binding.type}) in cloudflare.config.ts.`,
      )
    }
  }

  return missing
}
