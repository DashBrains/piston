import { Model } from '@pistonjs/database'
import { primaryModelReads } from '@pistonjs/database/worker'
import { getTableColumns, getTableName, sql } from 'drizzle-orm'
import { type SQLiteColumn, type SQLiteTable } from 'drizzle-orm/sqlite-core'
import { listFilePages, removeFiles } from '../bucket-files.js'
import { filePrefix } from '../file-keys.js'
import { FileField } from './file-field.js'

const units = {
  second: 1000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
} as const

type Unit = keyof typeof units
type Duration = `${bigint} ${Unit | `${Unit}s`}`

interface CleanupOptions {
  readonly olderThan?: Duration
}

interface FileModel {
  readonly name: string
  readonly definedFields?: typeof Model.definedFields
  readonly table: SQLiteTable
}

let appModels: readonly (typeof Model)[] = []

export function connectFileModels(
  classes: Readonly<Record<string, unknown>>,
): void {
  appModels = Object.values(classes).filter(isModel)
}

/** Removes old bucket objects that no file field in the database uses. */
export async function removeUnusedFiles(
  model: FileModel,
  { olderThan = '1 day' }: CleanupOptions = {},
): Promise<number> {
  const cutoff = Date.now() - minimumAge(olderThan)

  const columns = fileColumns(model)

  if (columns.length === 0) return 0

  const reads = primaryModelReads(model)
  const table = getTableName(model.table)
  let lookupColumns: readonly SQLiteColumn[] | undefined
  let removed = 0

  for (const column of columns) {
    for (const visibility of ['files', 'public'] as const) {
      const prefix = filePrefix({
        objectId: reads.objectId,
        table,
        column: column.name,
        visibility,
      })

      for await (const page of listFilePages(prefix)) {
        const old = page
          .filter(({ uploaded }) => uploaded.getTime() < cutoff)
          .map(({ key }) => key)

        if (old.length === 0) continue

        let unused = await unreferenced(reads, column, old)

        if (unused.length === 0) continue

        // Renames can leave a live key under an older table or column name.
        lookupColumns ??= [
          ...columns,
          ...[...new Set(reads.models(appModels))]
            .filter(isModel)
            .filter((candidate) => candidate !== model)
            .flatMap(fileColumns),
        ]

        for (const other of lookupColumns) {
          if (other === column) continue

          unused = await unreferenced(reads, other, unused)

          if (unused.length === 0) break
        }

        // A page that fails stops the scan. The next run finds its files again.
        if (unused.length > 0) await removeFiles(unused)

        removed += unused.length
      }
    }
  }

  return removed
}

function isModel(value: unknown): value is typeof Model {
  return typeof value === 'function' && value.prototype instanceof Model
}

function fileColumns(model: FileModel): SQLiteColumn[] {
  const fields = Object.entries(model.definedFields ?? {}).filter(
    ([, field]) => field instanceof FileField,
  )

  if (fields.length === 0) return []

  const columns = getTableColumns(model.table)

  return fields.map(([field]) => {
    const column = columns[field]

    if (column === undefined) {
      throw new Error(`${model.name} has no database column for ${field}.`)
    }

    return column
  })
}

async function unreferenced(
  reads: ReturnType<typeof primaryModelReads>,
  column: SQLiteColumn,
  candidates: readonly string[],
): Promise<string[]> {
  const key = sql`json_extract(${column}, '$.key')`

  const saved = await reads.all<{ key: string }>(sql`
    select ${key} as key from ${column.table}
    where ${key} in (select value from json_each(${JSON.stringify(candidates)}))
  `)

  const used = new Set(saved.map(({ key }) => key))

  return candidates.filter((key) => !used.has(key))
}

function minimumAge(duration: Duration): number {
  const match = /^(\d+) (second|minute|hour|day)s?$/.exec(duration)
  const unit = match?.[2] as Unit | undefined

  if (unit === undefined) {
    throw new TypeError(
      'olderThan must be a whole number of seconds, minutes, hours or days.',
    )
  }

  const age = Number(match?.[1]) * units[unit]

  // R2 dates completed puts. The row write follows the file puts in the same save.
  if (!Number.isSafeInteger(age) || age < units.day) {
    throw new RangeError(
      'olderThan must be at least 1 day and within a safe duration.',
    )
  }

  return age
}
