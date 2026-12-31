import { readFileSync } from 'node:fs'
import path from 'node:path'
import {
  generateSQLiteDrizzleJson,
  generateSQLiteMigration,
} from 'drizzle-kit/api'
import { schemaFile } from './directory.js'

export { schemaFile }

export interface Column {
  readonly name: string
  readonly type: string
  readonly notNull: boolean
  readonly default?: unknown
}

export interface ForeignKey {
  readonly name: string
  readonly tableFrom: string
  readonly columnsFrom: readonly string[]
  readonly tableTo: string
  readonly columnsTo: readonly string[]
  readonly onDelete?: string
  readonly onUpdate?: string
}

type Named<T> = Readonly<Record<string, T>>
type WithColumns = Named<{ readonly columns: readonly string[] }>

export interface Table {
  readonly name: string
  readonly columns: Named<Column>
  readonly indexes: Named<{
    readonly columns: readonly string[]
    readonly isUnique?: boolean
  }>
  readonly foreignKeys: Named<ForeignKey>
  readonly compositePrimaryKeys: WithColumns
  readonly uniqueConstraints: WithColumns
  readonly checkConstraints: Named<unknown>
}

/** What the migrations add up to, in Drizzle Kit's format. */
export interface Snapshot {
  id: string
  readonly tables: Named<Table>
}

/** Drizzle Kit gives each snapshot a random ID. A fixed one keeps diffs small. */
const origin = '00000000-0000-0000-0000-000000000000'

export async function readSnapshot(
  root: string,
  file: string = schemaFile,
): Promise<Snapshot> {
  try {
    const snapshot = JSON.parse(
      readFileSync(path.join(root, file), 'utf8'),
    ) as Snapshot

    // Drizzle Kit checks the format of what it compares.
    await generateSQLiteMigration(snapshot, snapshot)

    return snapshot
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw new Error(`${file}: ${String(cause)}`, { cause })
    }

    return generateSQLiteDrizzleJson({}) as Promise<Snapshot>
  }
}

export async function snapshotOf(
  tables: Readonly<Record<string, unknown>>,
  file: string = schemaFile,
): Promise<Snapshot> {
  const snapshot = (await generateSQLiteDrizzleJson({ ...tables })) as Snapshot
  snapshot.id = origin

  for (const table of Object.keys(tables)) {
    if (!Object.hasOwn(snapshot.tables, table)) {
      throw new Error(
        `${table}: Drizzle Kit could not include this table in ${file}.`,
      )
    }
  }

  return snapshot
}

/** A name can be `constructor`, which every object already has. */
export function own<T>(entries: Named<T>, name: string): T | undefined {
  return Object.hasOwn(entries, name) ? entries[name] : undefined
}
