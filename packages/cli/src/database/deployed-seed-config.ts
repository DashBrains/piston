import {
  type CloudflareConfig,
  type WorkerConfig,
} from '@cloudflare/vite-plugin'
import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type Plugin } from 'vite'
import { jobsPackage, storagePackage } from '../application-packages.js'
import { databaseBinding } from './binding.js'

export interface DeployedSeedTarget {
  readonly account: string
  readonly environment: string
  readonly databaseId: string
}

const seedBindingsModule = 'virtual:piston-deployed-seed-bindings'

/** Installs explicit errors at the import boundary for bindings left out of workerd. */
export function deployedSeedBindings(
  readRefused: () => Record<string, string>,
): Plugin {
  return {
    name: 'piston:deployed-seed-bindings',
    resolveId(id) {
      if (id === seedBindingsModule) return `\0${id}`
    },
    transform(code, id) {
      if (
        id === `\0${seedBindingsModule}` ||
        !code.includes('cloudflare:workers')
      )
        return

      const output = new MagicString(code)

      walk(this.parse(code), {
        enter(node) {
          if (
            node.type !== 'ImportDeclaration' &&
            node.type !== 'ImportExpression' &&
            node.type !== 'ExportNamedDeclaration' &&
            node.type !== 'ExportAllDeclaration'
          )
            return

          const source = node.source

          if (
            source?.type === 'Literal' &&
            source.value === 'cloudflare:workers'
          ) {
            output.overwrite(
              source.start,
              source.end,
              JSON.stringify(seedBindingsModule),
            )
          }
        },
      })

      if (output.hasChanged())
        return {
          code: output.toString(),
          map: output.generateMap({ hires: true }),
        }
    },
    load(id) {
      if (id !== `\0${seedBindingsModule}`) return

      return [
        "import * as runtime from 'cloudflare:workers'",
        "export * from 'cloudflare:workers'",
        'const refuse = (binding) => () => {',
        '  throw new Error(`Deployed seeds can use only D1 and text bindings. ${binding} is unavailable.`)',
        '}',
        'export const env = { ...runtime.env }',
        `for (const [name, type] of ${JSON.stringify(Object.entries(readRefused()))}) {`,
        // A class may keep a binding when it loads, so only its use fails.
        '  const fail = refuse(`${name} (${type})`)',
        '  env[name] = new Proxy(fail, { get: fail, has: fail, set: fail })',
        '}',
        'export const exports = new Proxy(runtime.exports, { get: (_, name) => refuse(`Durable Object or Worker export ${String(name)}`)() })',
      ].join('\n')
    },
  }
}

export interface DeployedSeedConfig extends DeployedSeedTarget {
  readonly name: string
  readonly remoteBindings: boolean
}

export function deployedSeedConfig(
  config: CloudflareConfig,
  worker: WorkerConfig,
  target: DeployedSeedConfig,
  packages: ReadonlySet<string>,
): { config: CloudflareConfig; refused: Record<string, string> } {
  const env: NonNullable<WorkerConfig['env']> = Object.create(null)

  env[databaseBinding] = {
    type: 'd1',
    id: target.databaseId,
    dev: { remote: target.remoteBindings },
  }

  const refused: Record<string, string> = Object.create(null)

  if (packages.has(jobsPackage)) {
    refused.JOBS = 'queue'
    refused.FAILED_JOBS = 'queue'
  }

  if (packages.has(storagePackage)) refused.BUCKET = 'r2'

  for (const [name, binding] of Object.entries(worker.env ?? {})) {
    if (name === databaseBinding || !binding) continue

    if (binding.type === 'text') {
      env[name] = binding
      delete refused[name]
    } else if (binding.type !== 'secret') {
      refused[name] = binding.type
    } else {
      delete refused[name]
    }
  }

  return {
    config: {
      accountId: target.account,
      complianceRegion: config.complianceRegion,
      worker: {
        name: target.name,
        entrypoint: worker.entrypoint,
        compatibilityDate: worker.compatibilityDate,
        compatibilityFlags: worker.compatibilityFlags,
        env,
      },
    },
    refused,
  }
}
