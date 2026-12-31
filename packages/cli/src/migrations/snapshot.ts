import { readFileSync } from 'node:fs'
import path from 'node:path'
import { generateSQLiteDrizzleJson } from 'drizzle-kit/api'

export const schemaFile = 'db/schema.json'

export interface Table {
  readonly columns: Readonly<
    Record<
      string,
      {
        readonly type: string
        readonly notNull: boolean
        readonly default?: unknown
      }
    >
  >
  readonly indexes: Readonly<Record<string, unknown>>
}

/** What the migrations add up to, in Drizzle Kit's format. */
export interface Snapshot {
  id: string
  readonly tables: Readonly<Record<string, Table>>
}

/** Drizzle Kit gives each snapshot a random ID. A fixed one keeps diffs small. */
const origin = '00000000-0000-0000-0000-000000000000'

export function readSnapshot(root: string): Promise<Snapshot> | Snapshot {
  try {
    return JSON.parse(
      readFileSync(path.join(root, schemaFile), 'utf8'),
    ) as Snapshot
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`${schemaFile}: ${String(cause)}`, { cause })
    }

    return generateSQLiteDrizzleJson({})
  }
}

export async function snapshotOf(
  tables: Readonly<Record<string, unknown>>,
): Promise<Snapshot> {
  const snapshot: Snapshot = await generateSQLiteDrizzleJson({ ...tables })
  snapshot.id = origin

  for (const table of Object.keys(tables)) {
    if (!Object.hasOwn(snapshot.tables, table)) {
      throw new Error(
        `${table}: Drizzle Kit could not include this table in ${schemaFile}.`,
      )
    }
  }

  return snapshot
}

/** A table can be called `constructor`, which every object already has. */
export function ownTable(snapshot: Snapshot, name: string): Table | undefined {
  return Object.hasOwn(snapshot.tables, name)
    ? snapshot.tables[name]
    : undefined
}
