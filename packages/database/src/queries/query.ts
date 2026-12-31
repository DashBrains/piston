import { SQL, and, asc, count, desc, eq, is, sql } from 'drizzle-orm'
import {
  type AssociationName,
  type Included,
  loadAssociations,
} from '../associations/index.js'
import { runQuery } from '../connection/index.js'
import {
  RecordNotFound,
  type Source,
  columnOf,
  findRecords,
} from '../records/index.js'
import { type Filter, conditionsFor } from './conditions.js'

interface Parts {
  readonly conditions: readonly SQL[]
  readonly orders: readonly SQL[]
  readonly limit?: number
  readonly includes: readonly string[]
}

const everything: Parts = { conditions: [], orders: [], includes: [] }

/**
 * A query for the records of one model. Each method returns a new query, and
 * awaiting it runs it. An `async` function that returns a query also runs it,
 * so a method that others chain from must not be `async`.
 *
 * `Query<User>` is enough for a type of your own. It then checks a filter
 * against the whole record, where the query that a model returns knows which
 * names are fields.
 */
export class Query<Model, Row = Model> implements PromiseLike<Model[]> {
  readonly #source: Source
  readonly #parts: Parts

  constructor(source: Source, parts: Parts = everything) {
    this.#source = source
    this.#parts = parts
  }

  /**
   * Keeps the records that match every field, or a Drizzle condition. The type
   * accepts undefined only because Drizzle's `or()` can return it.
   *
   * Check request data with Zod before you pass it in. JSON can hold an object
   * such as `{ "not": null }`, a list or null in place of a text, and each one
   * matches records that the text would not.
   */
  where(filter: Filter<Row> | SQL | undefined): Query<Model, Row> {
    // An untyped caller can pass null too.
    if (filter === undefined || filter === null)
      throw new Error('where() needs a filter.')

    // Drizzle does not put brackets around a condition that holds an "or".
    const added = is(filter, SQL)
      ? [sql`(${filter})`]
      : Object.entries(filter).flatMap(([field, value]) =>
          conditionsFor(field, columnOf(this.#source, field), value),
        )

    return this.#with({ conditions: [...this.#parts.conditions, ...added] })
  }

  /** Sorts by a field. A second call sorts the records that are equal. */
  order(
    field: keyof Row & string,
    direction: 'asc' | 'desc' = 'asc',
  ): Query<Model, Row> {
    const column = columnOf(this.#source, field)

    if (direction !== 'asc' && direction !== 'desc') {
      throw new Error(`order() sorts by asc or desc, not ${String(direction)}.`)
    }

    const added = direction === 'desc' ? desc(column) : asc(column)

    return this.#with({ orders: [...this.#parts.orders, added] })
  }

  limit(count: number): Query<Model, Row> {
    // SQLite reads a negative limit as no limit.
    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error(`limit() needs a whole number from 0, not ${count}.`)
    }

    return this.#with({ limit: count })
  }

  /** Loads associations with one more query for each name. */
  include<const Names extends readonly AssociationName<Model>[]>(
    ...names: Names
  ): Query<Included<Model, Names>, Row> {
    return new Query(this.#source, {
      ...this.#parts,
      includes: [...new Set([...this.#parts.includes, ...names])],
    })
  }

  /** Returns the first record, or null. Without an order, it has the lowest ID. */
  async first(): Promise<Model | null> {
    const { orders, limit = 1 } = this.#parts

    const [record] = await this.#with({
      orders: orders.length > 0 ? orders : [asc(columnOf(this.#source, 'id'))],
      limit: Math.min(limit, 1),
    })

    return record ?? null
  }

  /** Returns the matching record with this ID, or throws `RecordNotFound`. */
  async find(id: number | string): Promise<Model> {
    // A URL carries an ID as text. Any other text cannot match a record.
    const number = /^\d+$/.test(String(id)) ? Number(id) : NaN

    if (Number.isSafeInteger(number)) {
      const [record] = await this.#with({
        conditions: [
          ...this.#parts.conditions,
          eq(columnOf(this.#source, 'id'), number),
        ],
      })

      if (record !== undefined) return record
    }

    throw new RecordNotFound(this.#source.name, id)
  }

  /** Counts the records in the database, without loading them. */
  async count(): Promise<number> {
    const { conditions, limit = Infinity } = this.#parts

    const [row] = await runQuery(this.#source, (database) =>
      database
        .select({ total: count() })
        .from(this.#source.table)
        .where(and(...conditions)),
    )

    return Math.min(row?.total ?? 0, limit)
  }

  /** Stops a forgotten `await` from sending an empty object as JSON. */
  toJSON(): never {
    throw new Error(
      `A query for ${this.#source.name} records cannot become JSON. Await it first.`,
    )
  }

  // Makes a query run when it is awaited.
  then<Result = Model[], Failure = never>(
    onResult?: ((records: Model[]) => PromiseLike<Result> | Result) | null,
    onError?: ((reason: unknown) => Failure | PromiseLike<Failure>) | null,
  ): Promise<Failure | Result> {
    return this.#run().then(onResult, onError)
  }

  async #run(): Promise<Model[]> {
    const records = await findRecords(this.#source, this.#parts)
    await loadAssociations(this.#source, records, this.#parts.includes)

    return records as Model[]
  }

  #with(parts: Partial<Parts>): Query<Model, Row> {
    return new Query(this.#source, { ...this.#parts, ...parts })
  }
}
