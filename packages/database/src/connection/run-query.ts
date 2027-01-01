import { DrizzleQueryError, type SQL } from 'drizzle-orm'
import { type RunnableQuery } from 'drizzle-orm/runnable-query'
import { type BaseSQLiteDatabase, type Result } from 'drizzle-orm/sqlite-core'
import { db } from './db.js'
import {
  type ModelName,
  objectConnection,
  storedInObject,
} from './object-connection.js'
import { hasOpenObjectTransaction } from './object-transaction.js'

export type ResultKind = 'sync' | 'async'

export type QueryDatabase<Kind extends ResultKind = ResultKind> = Pick<
  BaseSQLiteDatabase<Kind, unknown>,
  'select' | 'insert' | 'update' | 'delete'
>

/** Runs a model query against the database that owns its table. */
export async function runQuery<T>(
  model: { readonly name: string },
  query: (database: QueryDatabase) => PromiseLike<T>,
): Promise<T> {
  try {
    return await query(objectConnection(model)?.database ?? db())
  } catch (error) {
    throw queryError(error)
  }
}

interface ModelReads {
  readonly objectId: string | undefined
  models(appModels: readonly ModelName[]): readonly ModelName[]
  all<T>(query: SQL): Promise<T[]>
}

/** Reads rows from the primary database or the model's current object. */
export function primaryModelReads(model: {
  readonly name: string
}): ModelReads {
  const connection = objectConnection(model)

  // The D1 binding reads from the primary unless a replication session is opened.
  const database = connection?.database ?? db()

  return {
    objectId: connection?.id.toString(),
    models(appModels) {
      return connection === undefined
        ? appModels.filter((model) => !storedInObject(model))
        : (connection.owner.models ?? [])
    },
    async all<T>(query: SQL): Promise<T[]> {
      if (
        connection !== undefined &&
        hasOpenObjectTransaction(connection.storage)
      ) {
        throw new Error(
          'Read committed model rows outside the Durable Object storage transaction.',
        )
      }

      try {
        const rows = await database.all<T>(query)
        await connection?.storage.sync()

        return rows
      } catch (error) {
        throw queryError(error)
      }
    },
  }
}

interface RowQuery<T> extends RunnableQuery<T[], 'sqlite'> {
  all(): Result<ResultKind, T[]>
}

/** Runs related writes together in the database that owns their tables. */
export async function runBatch<T>(
  model: { readonly name: string },
  build: <Kind extends ResultKind>(
    database: QueryDatabase<Kind>,
  ) => readonly RowQuery<T>[],
): Promise<T[][]> {
  try {
    const connection = objectConnection(model)

    if (connection !== undefined) {
      const queries = build(connection.database)

      // Drizzle drops the result kind from SELECT's all(), but this driver is sync.
      return connection.storage.transactionSync(() =>
        queries.map((query) => query.all()),
      ) as T[][]
    }

    const database = db()
    const [first, ...rest] = build(database)

    if (first === undefined) return []

    return await database.batch([first, ...rest])
  } catch (error) {
    throw queryError(error)
  }
}

/** Drizzle's error message includes bound values, which can contain secrets. */
function queryError(error: unknown): unknown {
  if (!(error instanceof DrizzleQueryError)) return error

  return error.cause ?? new Error('The database could not run a query.')
}
