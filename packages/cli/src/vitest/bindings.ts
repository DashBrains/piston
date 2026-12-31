import { existsSync } from 'node:fs'
import path from 'node:path'
import { loadAndParseConfig } from '@cloudflare/config'
import { type LegacyWorkerOptions } from 'miniflare'
import { cloudflareConfigFile } from '../worker-settings.js'

/** Reads only the values declared in the config file for the test Worker. */
export async function readTestBindings(
  root: string,
  mode: string,
  reserved: ReadonlySet<string>,
): Promise<LegacyWorkerOptions['bindings']> {
  const file = path.join(root, cloudflareConfigFile)

  if (!existsSync(file)) return undefined

  const { config } = await loadAndParseConfig(file, { mode, isPreview: false })
  type Value = NonNullable<LegacyWorkerOptions['bindings']>[string]
  const values: [string, Value][] = []

  for (const [name, binding] of Object.entries(config.worker?.env ?? {})) {
    if (reserved.has(name)) continue
    if (binding.type !== 'text' && binding.type !== 'json') continue

    values.push([name, binding.value])
  }

  return Object.fromEntries(values)
}
