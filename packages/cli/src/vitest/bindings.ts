import { existsSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { loadAndParseConfig } from '@cloudflare/config'
import { type LegacyWorkerOptions } from 'miniflare'
import { normalizePath } from 'vite'
import { databaseBinding, withDatabase } from '../database/binding.js'
import { configureJobQueues } from '../jobs/queues.js'
import { storageBinding, withStorage } from '../storage/binding.js'
import { cloudflareConfigFile } from '../worker-settings.js'

/**
 * Fixed signing secret for `piston test`, so signed cookies, tokens and links
 * work without reading `.dev.vars`.
 */
export const testSecretKey = 'piston-test-secret-key-not-for-production'

const managedTestSecrets = new Set(['SECRET_KEY', 'SECRET_KEY_PREVIOUS'])

export interface TestBindingFeatures {
  readonly database: boolean
  readonly jobs: boolean
  readonly failedJobs: boolean
  readonly storage: boolean
}

export interface UnsupportedBinding {
  readonly name: string
  readonly type: string
}

export interface TestBindings {
  readonly bindings: LegacyWorkerOptions['bindings']
  readonly kvNamespaces: Record<string, string>
  readonly r2Buckets: Record<string, string>
  readonly ratelimits: NonNullable<LegacyWorkerOptions['ratelimits']>
  readonly unsupported: readonly UnsupportedBinding[]
  readonly files: readonly string[]
}

/**
 * Reads the bindings declared in `cloudflare.config.ts` that tests can emulate
 * locally: text and JSON values, KV namespaces, R2 buckets and rate limiters.
 * Resource IDs, bucket names and remote dev options are ignored so tests stay
 * local.
 */
export async function readTestBindings(
  root: string,
  mode: string,
  features: TestBindingFeatures,
): Promise<TestBindings | undefined> {
  const file = path.join(root, cloudflareConfigFile)

  if (!existsSync(file)) return undefined

  const { config, dependencies } = await loadAndParseConfig(file, {
    mode,
    isPreview: false,
  })

  const declaredEnv = config.worker?.env

  if (config.worker !== undefined) {
    const worker = { ...config.worker }

    if (features.database) worker.env = withDatabase(worker.env)
    if (features.storage) worker.env = withStorage(worker.env)
    if (features.jobs) configureJobQueues(worker, features.failedJobs)
  }

  const reserved = new Set([
    ...(features.database ? [databaseBinding] : []),
    ...(features.storage ? [storageBinding] : []),
    ...(features.jobs ? ['JOBS', 'FAILED_JOBS'] : []),
  ])

  type Value = NonNullable<LegacyWorkerOptions['bindings']>[string]
  type RateLimit = NonNullable<LegacyWorkerOptions['ratelimits']>[string]
  const values: [string, Value][] = []
  const kvNamespaces: [string, string][] = []
  const r2Buckets: [string, string][] = []
  const ratelimits: [string, RateLimit][] = []
  const unsupported: UnsupportedBinding[] = []

  for (const [name, binding] of Object.entries(declaredEnv ?? {})) {
    if (reserved.has(name)) continue
    if (binding.type === 'secret' && managedTestSecrets.has(name)) continue

    if (binding.type === 'text' || binding.type === 'json') {
      values.push([name, binding.value])
    } else if (binding.type === 'kv') {
      kvNamespaces.push([name, name])
    } else if (binding.type === 'r2') {
      r2Buckets.push([name, name])
    } else if (binding.type === 'rate-limit') {
      ratelimits.push([
        name,
        {
          namespace_id: binding.namespace,
          simple: binding.simple,
        },
      ])
    } else {
      unsupported.push({ name, type: binding.type })
    }
  }

  return {
    bindings: values.length > 0 ? Object.fromEntries(values) : undefined,
    kvNamespaces: Object.fromEntries(kvNamespaces),
    r2Buckets: Object.fromEntries(r2Buckets),
    ratelimits: Object.fromEntries(ratelimits),
    unsupported,
    files: [...new Set([...dependencies].map(normalizeFilePath))],
  }
}

export function formatUnsupportedBindings(
  bindings: readonly UnsupportedBinding[],
): string {
  const list = bindings.map(({ name, type }) => `${name} (${type})`).join(', ')

  return bindings.length === 1
    ? `Tests cannot provide this binding from ${cloudflareConfigFile}, so it is undefined: ${list}.`
    : `Tests cannot provide these bindings from ${cloudflareConfigFile}, so they are undefined: ${list}.`
}

export function normalizeFilePath(file: string): string {
  try {
    return normalizePath(realpathSync(file))
  } catch {
    return normalizePath(path.resolve(file))
  }
}
