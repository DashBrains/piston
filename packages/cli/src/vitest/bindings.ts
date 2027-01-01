import { existsSync } from 'node:fs'
import path from 'node:path'
import { loadAndParseConfig } from '@cloudflare/config'
import { type LegacyWorkerOptions } from 'miniflare'
import { cloudflareConfigFile } from '../worker-settings.js'

export interface TestBindings {
  readonly bindings: LegacyWorkerOptions['bindings']
  readonly kvNamespaces: Record<string, string>
  readonly r2Buckets: Record<string, string>
}

/**
 * Reads the bindings declared in `cloudflare.config.ts` that tests can emulate
 * locally: text and JSON values, KV namespaces and R2 buckets. Resource IDs,
 * bucket names and remote dev options are ignored so tests stay local.
 */
export async function readTestBindings(
  root: string,
  mode: string,
  reserved: ReadonlySet<string>,
): Promise<TestBindings | undefined> {
  const file = path.join(root, cloudflareConfigFile)

  if (!existsSync(file)) return undefined

  const { config } = await loadAndParseConfig(file, { mode, isPreview: false })
  type Value = NonNullable<LegacyWorkerOptions['bindings']>[string]
  const values: [string, Value][] = []
  const kvNamespaces: [string, string][] = []
  const r2Buckets: [string, string][] = []

  for (const [name, binding] of Object.entries(config.worker?.env ?? {})) {
    if (reserved.has(name)) continue

    if (binding.type === 'text' || binding.type === 'json') {
      values.push([name, binding.value])
    } else if (binding.type === 'kv') {
      kvNamespaces.push([name, name])
    } else if (binding.type === 'r2') {
      r2Buckets.push([name, name])
    }
  }

  return {
    bindings: values.length > 0 ? Object.fromEntries(values) : undefined,
    kvNamespaces: Object.fromEntries(kvNamespaces),
    r2Buckets: Object.fromEntries(r2Buckets),
  }
}
