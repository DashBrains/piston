import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
)

const repoRoot = path.resolve(packageRoot, '..', '..')

function readManifest(relativePath) {
  const fullPath = path.join(repoRoot, relativePath)

  return JSON.parse(readFileSync(fullPath, 'utf8'))
}

function requireVersion(manifest, section, name) {
  const value = manifest[section]?.[name]

  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Missing ${section}.${name} in ${manifest.name}.`)
  }

  return value
}

function toRange(version) {
  return /^[0-9]/.test(version) ? `^${version}` : version
}

const root = readManifest('package.json')
const core = readManifest('packages/core/package.json')
const database = readManifest('packages/database/package.json')
const cli = readManifest('packages/cli/package.json')

const versions = {
  hono: requireVersion(core, 'peerDependencies', 'hono'),
  zod: requireVersion(core, 'peerDependencies', 'zod'),
  'drizzle-orm': requireVersion(database, 'peerDependencies', 'drizzle-orm'),
  cf: requireVersion(cli, 'peerDependencies', 'cf'),
  vite: requireVersion(cli, 'peerDependencies', 'vite'),
  vitest: requireVersion(cli, 'peerDependencies', 'vitest'),
  typescript: toRange(requireVersion(root, 'devDependencies', 'typescript')),
  eslint: toRange(requireVersion(root, 'devDependencies', 'eslint')),
  // Not direct dependencies in the root manifest; paired with the eslint version above.
  '@eslint/js': '^10.0.1',
  'typescript-eslint': '^8.77.0',
}

const distDir = path.join(packageRoot, 'dist')
mkdirSync(distDir, { recursive: true })

writeFileSync(
  path.join(distDir, 'versions.json'),
  `${JSON.stringify(versions, null, 2)}\n`,
)
