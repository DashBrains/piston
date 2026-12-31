import { type AppClasses } from '../autoload/app-classes.js'
import { cloudflareConfigFile } from '../worker-settings.js'

const liveObject = { type: 'durable-object', storage: 'sqlite' } as const

const goneStates: ReadonlySet<string> = new Set([
  'deleted',
  'renamed',
  'transferred',
])

interface WorkerExport {
  readonly type: string
  readonly state?: string | undefined
}

/** Adds the application's Durable Objects to the exports that it declared. */
export function withObjects<Declared extends WorkerExport>(
  declared: Readonly<Record<string, Declared>> | undefined,
  objects: AppClasses,
): Record<string, Declared | typeof liveObject> {
  const exports: Record<string, Declared | typeof liveObject> = { ...declared }

  for (const [name, file] of objects) {
    const entry = exports[name]

    if (entry === undefined) {
      exports[name] = liveObject
      continue
    }

    if (entry.type !== 'durable-object') {
      throw new Error(
        `${cloudflareConfigFile} declares ${name} as a ${entry.type}, but ${file} holds a Durable Object with that name. Rename one of them.`,
      )
    }

    const state = 'state' in entry ? entry.state : undefined

    if (state !== undefined && goneStates.has(state)) {
      throw new Error(
        `${cloudflareConfigFile} marks ${name} as ${state}, but ${file} still exists. Remove the file or the entry.`,
      )
    }
  }

  return exports
}
