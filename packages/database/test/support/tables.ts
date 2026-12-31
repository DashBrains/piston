import { type Column } from 'drizzle-orm'
import { getTableConfig } from 'drizzle-orm/sqlite-core'
import { vi } from 'vitest'
import { schemasOf } from '../../src/schema/index.js'
import { d1 } from '../d1.js'

/** Creates empty tables with the keys and indexes that the models declare. */
export async function createTables(
  models: Readonly<Record<string, unknown>>,
): Promise<void> {
  const tables = Object.values(schemasOf(models).database).map(getTableConfig)

  const statements = tables.flatMap(
    ({ name, columns, foreignKeys, indexes }) => [
      `create table ${name} (${[
        ...columns.map(renderColumn),
        ...foreignKeys.map((key) => {
          const { columns: from, foreignTable } = key.reference()

          return `foreign key (${from[0]?.name}) references ${getTableConfig(foreignTable).name}(id)`
        }),
      ].join(', ')})`,
      ...indexes.map(
        ({ config }) =>
          `create index ${config.name} on ${name} (${(config.columns[0] as Column).name})`,
      ),
    ],
  )

  const { results } = await d1
    .prepare(
      `select name from sqlite_master where type = 'table' and name not like '\\_cf%' escape '\\' and name not like 'sqlite%'`,
    )
    .all<{ name: string }>()

  await d1.batch([
    // Models can refer to each other, so no order of drops suits them all.
    d1.prepare('pragma defer_foreign_keys = on'),
    ...results.map(({ name }) => d1.prepare(`drop table ${name}`)),
    ...statements.map((statement) => d1.prepare(statement)),
  ])
}

/** Collects the SQL that runs from now on. */
export function recordSql(): string[] {
  const statements: string[] = []
  const prepare = d1.prepare.bind(d1)

  vi.spyOn(d1, 'prepare').mockImplementation((statement) => {
    statements.push(statement)

    return prepare(statement)
  })

  return statements
}

function renderColumn(column: Column): string {
  return [
    column.name,
    column.getSQLType(),
    column.primary ? 'primary key autoincrement' : '',
    column.notNull ? 'not null' : '',
    column.isUnique ? 'unique' : '',
  ].join(' ')
}
