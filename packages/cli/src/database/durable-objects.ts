import { rmSync } from 'node:fs'
import path from 'node:path'
import { type WorkerConfig } from '@cloudflare/vite-plugin'
import { readObjectClasses } from '../autoload/objects.js'

const busyCodes: ReadonlySet<string> = new Set(['EBUSY', 'EPERM', 'EACCES'])

/**
 * Lists every Durable Object class name that belongs to this application's
 * Worker, combining `app/objects/` and `cloudflare.config.ts` exports.
 */
export function durableObjectClasses(
  root: string,
  worker: WorkerConfig,
): readonly string[] {
  const names = new Set<string>(readObjectClasses(root).keys())

  for (const [name, entry] of Object.entries(worker.exports ?? {})) {
    if (entry.type !== 'durable-object') continue

    names.add(name)

    if (entry.state === 'renamed') {
      names.add(entry.renamedTo)
    }
  }

  return [...names]
}

/**
 * Removes this Worker's local Durable Object namespace directories inside
 * `.cloudflare/state/v3/do`. Leaves other Workers and other state untouched.
 */
export function clearDurableObjects(
  stateFolder: string,
  workerName: string,
  classes: readonly string[],
): void {
  const objectsFolder = path.join(stateFolder, 'do')

  for (const className of classes) {
    // Miniflare names each namespace directory `${workerName}-${className}`.
    const namespaceKey = `${workerName}-${className}`
    const target = path.join(objectsFolder, namespaceKey)

    if (path.dirname(target) !== objectsFolder || target === objectsFolder) {
      throw new Error(
        `Refusing to remove unexpected Durable Object path for ${className}.`,
      )
    }

    try {
      rmSync(target, { recursive: true, force: true })
    } catch (cause) {
      const code = (cause as NodeJS.ErrnoException).code

      if (code !== undefined && busyCodes.has(code)) {
        throw new Error(
          `Could not clear local Durable Object storage for ${className} because another process is using it. Stop any local server and run piston db reset again.`,
          { cause },
        )
      }

      throw cause
    }
  }
}
