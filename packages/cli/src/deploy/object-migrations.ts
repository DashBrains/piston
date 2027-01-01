import * as z from 'zod'
import { readObjectClasses } from '../autoload/objects.js'
import { objectTarget } from '../migrations/directory.js'
import { readObjectMigrations } from '../migrations/read.js'
import {
  type SchemaRemoval,
  unsafeMigrations,
} from '../migrations/unsafe-migrations.js'
import { type BuildOutput } from './build-output.js'
import { type LiveWorker } from './live-worker.js'
import { liveObjectClasses } from './object-classes.js'

export const objectMigrationsBinding = 'PISTON_OBJECT_MIGRATIONS'

const recordSchema = z.record(z.string(), z.string().min(1))

export interface ObjectSchemaRemoval extends SchemaRemoval {
  readonly object: string
  readonly directory: string
}

interface ObjectMigrations {
  readonly binding: { type: 'text'; value: string } | undefined
  readonly removals: readonly ObjectSchemaRemoval[]
}

export async function planObjectMigrations(
  root: string,
  output: BuildOutput,
  live: LiveWorker | undefined,
): Promise<ObjectMigrations> {
  const classes = readObjectClasses(root)
  const liveNames = priorClassNames(output, live)
  let record: Map<string, string> | undefined
  const latest = new Map<string, string>()
  const removals: ObjectSchemaRemoval[] = []

  for (const [object, file] of classes) {
    const target = objectTarget(object, file)
    const { directory } = target
    const migrations = await readObjectMigrations(root, directory)
    const newest = migrations.at(-1)

    if (newest === undefined) continue

    latest.set(object, newest.name)

    const liveName = liveNames.get(object)

    if (liveName === undefined) continue

    record ??= readRecord(live)
    const last = record.get(liveName)

    if (last === undefined || last === newest.name) continue

    const index = migrations.findIndex(({ name }) => name === last)

    if (index === -1) {
      throw new Error(
        `The live Durable Object class ${liveName} was deployed with migration ${last}. Restore ${directory}/${last} before deploying.`,
      )
    }

    const applied = migrations.slice(0, index + 1).map(({ name }) => name)

    for (const removal of await unsafeMigrations(root, target, applied)) {
      removals.push({ ...removal, object, directory })
    }
  }

  const binding: ObjectMigrations['binding'] =
    latest.size === 0
      ? undefined
      : {
          type: 'text',
          value: JSON.stringify(Object.fromEntries(latest)),
        }

  return { binding, removals }
}

function priorClassNames(
  { worker }: BuildOutput,
  live: LiveWorker | undefined,
): Map<string, string> {
  const names = new Map<string, string>()

  for (const name of liveObjectClasses(live)) {
    const entry = worker.exports?.[name]

    const renamedTo =
      entry?.type === 'durable-object' && entry.state === 'renamed'
        ? entry.renamedTo
        : undefined

    names.set(renamedTo ?? name, name)
  }

  return names
}

function readRecord(live: LiveWorker | undefined): Map<string, string> {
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
      `The live Worker's ${objectMigrationsBinding} binding is not a valid migration record.`,
      { cause },
    )
  }
}
