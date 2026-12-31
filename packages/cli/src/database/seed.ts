import { realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import MagicString from 'magic-string'
import { type Plugin, createServer, normalizePath, parseSync } from 'vite'
import { autoload } from '../autoload/index.js'
import { classesFile } from '../autoload/generated-files.js'
import { pendingMigrations } from '../migrations/pending.js'
import { loadViteResolve } from '../run-in-node.js'
import { workerSettings } from '../worker-settings.js'
import { databaseBinding, defaultDatabase } from './binding.js'

export const seedFile = 'db/seeds.ts'
const seedEntry = '.piston/seed-worker.js'
const virtualSeedEntry = `\0${seedEntry}`
const seedRunnerExport = '__pistonSeed'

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

/** Executes `db/seeds.ts` in workerd without checking for migrations. */
export async function runSeeds(root: string): Promise<void> {
  const resolvedRoot = normalizePath(realpathSync(root))
  const resolve = await loadViteResolve(root)

  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    ...(resolve !== undefined && { resolve }),
    server: { host: '127.0.0.1', port: 0, watch: null, ws: false },
    plugins: [
      autoload({ routes: false }),
      seedWorkerPlugin(resolvedRoot),
      cloudflare({
        // Avoid port 9229 conflicts with a running dev server or parallel tests.
        inspectorPort: false,
        remoteBindings: false,
        containers: false,
        config(config) {
          const binding = config.worker.env?.[databaseBinding]

          if (binding && binding.type !== 'd1') {
            throw new Error('The Worker binding DB must be a D1 database.')
          }

          const worker = { ...config.worker }
          delete worker.assets

          return {
            ...config,
            worker: {
              ...workerSettings,
              ...worker,
              entrypoint: seedEntry,
              env: { [databaseBinding]: defaultDatabase, ...worker.env },
            },
          }
        },
      }),
    ],
  })

  try {
    await server.listen()
    const url = server.resolvedUrls?.local[0]

    if (url === undefined) {
      throw new Error('The seed worker did not start.')
    }

    const response = await fetch(new URL('/__piston_seed__', url), {
      method: 'POST',
    })

    if (!response.ok) {
      const text = await response.text()
      throw new Error(formatSeedError(text, undefined, resolvedRoot))
    }

    const result = (await response.json()) as SeedResponse

    if (result.status === 'error') {
      throw new Error(
        formatSeedError(result.message, result.stack, resolvedRoot),
      )
    }
  } finally {
    await server.close()
  }
}

function seedWorkerPlugin(resolvedRoot: string): Plugin {
  const entryPath = `${resolvedRoot}/${seedEntry}`
  const seedPath = `${resolvedRoot}/${seedFile}`

  return {
    name: 'piston:seed-worker',
    // Runs before Oxc so the MagicString map chains cleanly with TS stripping.
    enforce: 'pre',
    resolveId(id) {
      if (id === seedEntry || normalizePath(id) === entryPath) {
        return virtualSeedEntry
      }
    },
    load(id) {
      if (id !== virtualSeedEntry) return

      return renderSeedWorker(`/${seedFile}`)
    },
    transform(code, id) {
      const file = normalizePath(id.split('?', 1)[0] ?? id)

      if (file !== seedPath) return

      return wrapSeedModule(file, code)
    },
  }
}

/**
 * Wraps the statements of `db/seeds.ts` in an exported async function so they
 * execute inside `fetch()` rather than across the module runner's Durable
 * Object RPC boundary, which strips stack traces on thrown errors.
 */
function wrapSeedModule(
  file: string,
  code: string,
): { code: string; map: ReturnType<MagicString['generateMap']> } | undefined {
  const parsed = parseSync(file, code)

  if (parsed.errors.length > 0) return undefined

  const { body } = parsed.program

  const hasExport = body.some(
    ({ type }) =>
      type === 'ExportNamedDeclaration' ||
      type === 'ExportDefaultDeclaration' ||
      type === 'ExportAllDeclaration',
  )

  if (hasExport) return undefined

  let firstStatementIndex = 0

  while (
    firstStatementIndex < body.length &&
    body[firstStatementIndex]?.type === 'ImportDeclaration'
  ) {
    firstStatementIndex += 1
  }

  // Leave unusual files with imports after statements untouched.
  for (let index = firstStatementIndex; index < body.length; index += 1) {
    if (body[index]?.type === 'ImportDeclaration') return undefined
  }

  const start =
    firstStatementIndex > 0 ? (body[firstStatementIndex - 1]?.end ?? 0) : 0

  const prefix =
    start > 0
      ? `;export async function ${seedRunnerExport}() { `
      : `export async function ${seedRunnerExport}() { `

  const output = new MagicString(code)
  output.prependRight(start, prefix)
  output.append('\n}')

  return { code: output.toString(), map: output.generateMap({ hires: true }) }
}

function renderSeedWorker(seedPath: string): string {
  return [
    `import ${JSON.stringify(`/${classesFile}`)}`,
    'export default {',
    '  async fetch() {',
    '    try {',
    `      const seedModule = await import(${JSON.stringify(seedPath)})`,
    `      if (typeof seedModule.${seedRunnerExport} === 'function') {`,
    `        await seedModule.${seedRunnerExport}()`,
    '      }',
    `      return Response.json({ status: 'ok' })`,
    '    } catch (error) {',
    '      const message = error instanceof Error ? error.message : String(error)',
    '      const stack = error instanceof Error ? error.stack : undefined',
    `      return Response.json({ status: 'error', message, stack })`,
    '    }',
    '  },',
    '}',
    '',
  ].join('\n')
}

function formatSeedError(
  rawMessage: string,
  stack: string | undefined,
  root: string,
): string {
  const message = rawMessage.replaceAll(`${root}/`, '').trim()
  const location = findLocation(stack, root) ?? findLocation(message, root)

  if (location === undefined || message.includes(location)) return message

  return `${location}: ${message}`
}

function findLocation(
  text: string | undefined,
  root: string,
): string | undefined {
  if (text === undefined) return undefined

  const normalized = text
    .replaceAll(`file://${root}/`, '')
    .replaceAll(`${root}/`, '')

  const match =
    /(?:^|[\s(/])((?:db\/seeds\.ts|(?:app|config)\/[^\s):?]+):\d+)/m.exec(
      normalized,
    )

  return match?.[1]
}
