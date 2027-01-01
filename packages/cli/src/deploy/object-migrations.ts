import * as z from 'zod'
import { readObjectClasses } from '../autoload/objects.js'
import { objectTarget } from '../migrations/directory.js'
import { readObjectMigrations } from '../migrations/read.js'
import { type BuildOutput } from './build-output.js'
import { type LiveWorker } from './live-worker.js'
import { destructiveMigrations } from './migration-changes.js'
import { currentClass, liveObjectClasses } from './object-classes.js'

export const objectMigrationsBinding = 'PISTON_OBJECT_MIGRATIONS'

const maxRecord = 5 * 1024
const recordSchema = z.record(z.string(), z.array(z.string()))

interface ObjectMigrations {
  readonly binding: { type: 'text'; value: string } | undefined
  readonly changes: readonly string[]
}

export async function planObjectMigrations(
  root: string,
  output: BuildOutput,
  live: LiveWorker | undefined,
): Promise<ObjectMigrations> {
  const liveNames = priorClassNames(output, live)
  const record = liveObjectMigrations(live)
  const shipped: [string, string[]][] = []
  const changes: string[] = []

  for (const [object, file] of readObjectClasses(root)) {
    const target = objectTarget(object, file)
    const migrations = await readObjectMigrations(root, target.directory)
    const versions = migrations.map(({ name }) => version(name))

    if (versions.length > 0) shipped.push([object, versions])

    const liveName = liveNames.get(object)
    const deployed = liveName === undefined ? undefined : record.get(liveName)

    if (deployed === undefined) continue

    const missing = deployed.filter((name) => !versions.includes(name))

    if (missing.length > 0) {
      throw new Error(
        `The live Durable Object class ${liveName} has migrations that are not in ${target.directory}: ${missing.join(', ')}. Restore these files before deploying.`,
      )
    }

    const applied = migrations
      .map(({ name }) => name)
      .filter((name) => deployed.includes(version(name)))

    changes.push(...(await destructiveMigrations(root, target, applied)))
  }

  const value = JSON.stringify(Object.fromEntries(shipped))

  if (value.length > maxRecord) {
    throw new Error(
      `The record of the Durable Object migrations has ${value.length} characters. Cloudflare allows ${maxRecord} in a Worker variable, which is about 300 migrations.`,
    )
  }

  return {
    binding: shipped.length === 0 ? undefined : { type: 'text', value },
    changes,
  }
}

/** The timestamp alone keeps the record short. */
function version(migration: string): string {
  return migration.match(/^\d{14}(?=_)/)?.[0] ?? migration
}

/** The name in the live Worker of each class that the build declares. */
function priorClassNames(
  output: BuildOutput,
  live: LiveWorker | undefined,
): Map<string, string> {
  return new Map(
    liveObjectClasses(live).map((name) => [currentClass(output, name), name]),
  )
}

export function liveObjectMigrations(
  live: LiveWorker | undefined,
): ReadonlyMap<string, string[]> {
  const binding = live?.bindings.find(
    ({ name, type }) =>
      name === objectMigrationsBinding && type === 'plain_text',
  )

  if (binding === undefined) return new Map()

  try {
    const record = recordSchema.parse(JSON.parse(binding.text ?? ''))

    return new Map(Object.entries(record))
  } catch (cause) {
    throw new Error(
      `The live Worker's ${objectMigrationsBinding} binding is not a valid migration record. Delete the variable in the Cloudflare dashboard to start a new one.`,
      { cause },
    )
  }
}
