import { AsyncLocalStorage } from 'node:async_hooks'
import { drizzle } from 'drizzle-orm/durable-sqlite'
import {
  MigrationFailed,
  type ObjectConnection,
  type ObjectWithModels,
  registerObjectModels,
} from '../connection/index.js'

export interface ObjectMigration {
  readonly name: string
  readonly queries: readonly string[]
}

export interface ObjectTables {
  /** Applies the pending migrations. */
  open(storage: DurableObjectStorage): void
  /** Runs code of the application with this storage. */
  run<T>(storage: DurableObjectStorage, callback: () => T): T
}

const migrationsKey = '~piston:migrations'
const current = new AsyncLocalStorage<ObjectConnection>()
const currentConnection = current.getStore.bind(current)

/** Gives a Durable Object class its tables and their migrations. */
export function objectTables(
  owner: ObjectWithModels,
  migrations: readonly ObjectMigration[],
): ObjectTables {
  registerObjectModels(owner, currentConnection)

  return {
    open(storage) {
      if (migrations.length === 0) return

      const applied = new Set(storage.kv.get<string[]>(migrationsKey))

      for (const { name, queries } of migrations) {
        if (applied.has(name)) continue

        try {
          storage.transactionSync(() => {
            for (const query of queries) storage.sql.exec(query)
            checkDeferredForeignKeys(storage.sql)
            storage.kv.put(migrationsKey, [...applied, name])
          })
        } catch (cause) {
          throw new MigrationFailed(owner.name, name, { cause })
        }

        applied.add(name)
      }
    },
    run(storage, callback) {
      const database = drizzle(storage)

      return current.run({ owner, database, storage }, callback)
    },
  }
}

/** workerd checks deferred constraints at the implicit commit, after this migration returns. */
function checkDeferredForeignKeys(sql: SqlStorage): void {
  const { defer_foreign_keys } = sql
    .exec<{ defer_foreign_keys: number }>('PRAGMA defer_foreign_keys')
    .one()

  if (defer_foreign_keys === 0) return

  const violations = sql.exec<{ table: string; parent: string }>(
    'PRAGMA foreign_key_check',
  )

  const first = violations.next()
  violations.close()

  if (!first.done) {
    const { table, parent } = first.value
    throw new Error(
      `FOREIGN KEY constraint failed: ${table} refers to a missing row in ${parent}.`,
    )
  }

  // Deferral lasts until workerd's implicit commit. Keep it within this file.
  sql.exec('PRAGMA defer_foreign_keys = false')
}
