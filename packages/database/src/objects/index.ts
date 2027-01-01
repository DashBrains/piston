import { AsyncLocalStorage } from 'node:async_hooks'
import { drizzle } from 'drizzle-orm/durable-sqlite'
import {
  MigrationFailed,
  type ObjectConnection,
  type ObjectWithModels,
  registerObjectModels,
  trackObjectTransactions,
} from '../connection/index.js'
import { effectFields } from '../fields/index.js'

export interface ObjectMigration {
  readonly name: string
  readonly queries: readonly string[]
}

export interface ObjectTables {
  /** Applies the pending migrations. */
  open(storage: DurableObjectStorage): void
  /** Reads the applied versions, in the format of PISTON_OBJECT_MIGRATIONS. */
  appliedMigrations(storage: DurableObjectStorage): readonly string[]
  /** Runs code of the application with this storage. */
  run<T>(
    storage: DurableObjectStorage,
    id: DurableObjectId,
    callback: () => T,
  ): T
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

  const hasEffects = owner.models?.some(
    (model) => effectFields(model.definedFields).size > 0,
  )

  return {
    open(storage) {
      if (hasEffects) trackObjectTransactions(storage)
      if (migrations.length === 0) return

      const applied = new Set(storage.kv.get<string[]>(migrationsKey))

      for (const { name, queries } of migrations) {
        if (applied.has(name)) continue

        try {
          storage.transactionSync(() => {
            // An open cursor locks its table, so read each one to its end.
            for (const query of queries) storage.sql.exec(query).toArray()

            if (queries.some((query) => /defer_foreign_keys/i.test(query))) {
              checkDeferredForeignKeys(storage.sql)
            }

            storage.kv.put(migrationsKey, [...applied, name])
          })
        } catch (cause) {
          throw new MigrationFailed(owner.name, name, cause)
        }

        applied.add(name)
      }
    },
    appliedMigrations(storage) {
      return (storage.kv.get<string[]>(migrationsKey) ?? []).map(
        (name) => name.match(/^\d{14}(?=_)/)?.[0] ?? name,
      )
    },
    run(storage, id, callback) {
      const database = drizzle(storage)

      return current.run({ owner, id, database, storage }, callback)
    },
  }
}

/**
 * workerd checks deferred constraints at the implicit commit, after this
 * migration returns. It checks nothing when the file turned the deferral off.
 */
function checkDeferredForeignKeys(sql: SqlStorage): void {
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
