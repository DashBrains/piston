import { readFileSync } from 'node:fs'

export interface PeerVersions {
  readonly hono: string
  readonly zod: string
  readonly 'drizzle-orm': string
  readonly cf: string
  readonly vite: string
  readonly vitest: string
  readonly typescript: string
  readonly eslint: string
  readonly '@eslint/js': string
  readonly 'typescript-eslint': string
}

export interface ReleaseVersions {
  readonly piston: string
  readonly peers: PeerVersions
}

/** Reads create-piston's version and the peer versions written during build. */
export function readVersions(): ReleaseVersions {
  const manifest = readJson<{ version: string }>(
    new URL('../package.json', import.meta.url),
  )

  const peers = readJson<PeerVersions>(
    new URL('../dist/versions.json', import.meta.url),
  )

  return { piston: manifest.version, peers }
}

function readJson<T>(url: URL): T {
  return JSON.parse(readFileSync(url, 'utf8')) as T
}
