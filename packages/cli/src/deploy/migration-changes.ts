import { type MigrationTarget } from '../migrations/directory.js'
import {
  type SchemaRemoval,
  unsafeMigrations,
} from '../migrations/unsafe-migrations.js'

/** Describes what the migrations that are not in `applied` would remove. */
export async function destructiveMigrations(
  root: string,
  target: MigrationTarget,
  applied: readonly string[],
): Promise<string[]> {
  const { directory, object } = target
  let removals: SchemaRemoval[]

  try {
    removals = await unsafeMigrations(root, target, applied)
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause)

    return [
      `${directory} could not be checked, because its migrations fail on an empty database: ${reason}`,
    ]
  }

  const owner = object === undefined ? '' : ` in Durable Object class ${object}`

  return removals.map(
    (removal) =>
      `${directory}/${removal.migration} removes ${removedName(removal)}${owner}.`,
  )
}

function removedName({ table, column }: SchemaRemoval): string {
  const tableName = JSON.stringify(table)

  return column === undefined
    ? `table ${tableName}`
    : `column ${JSON.stringify(column)} from table ${tableName}`
}
