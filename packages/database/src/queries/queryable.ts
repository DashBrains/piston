import { type SQL } from 'drizzle-orm'
import { type AssociationName, type Included } from '../associations/index.js'
import { type OwnRow, type Source } from '../records/index.js'
import { type Filter } from './conditions.js'
import { Query } from './query.js'

type Direction = 'asc' | 'desc'

/** `never` accepts the constructor of every model. */
type ClassOf<Model> = abstract new (values: never) => Model

/** The query methods of a model class whose fields are known. */
export interface QueryMethods<Row> {
  /**
   * Finds the records that match every field, or a Drizzle condition.
   *
   * Check request data with Zod before you pass it in. JSON can hold an object
   * such as `{ "not": null }`, a list or null in place of a text, and each one
   * matches records that the text would not.
   */
  where<M>(
    this: ClassOf<M>,
    filter: Filter<Row> | SQL | undefined,
  ): Query<M, Row>
  /** Sorts by a field, from low to high unless the direction is `desc`. */
  order<M>(
    this: ClassOf<M>,
    field: keyof Row & string,
    direction?: Direction,
  ): Query<M, Row>
  limit<M>(this: ClassOf<M>, count: number): Query<M, Row>
  /** Loads associations with one more query for each name. */
  include<M, const Names extends readonly AssociationName<M>[]>(
    this: ClassOf<M>,
    ...names: Names
  ): Query<Included<M, Names>, Row>
  /** Returns the record with this ID, or throws `RecordNotFound`. */
  find<M>(this: ClassOf<M>, id: number | string): Promise<M>
  /** Returns the record with the lowest ID, or null. */
  first<M>(this: ClassOf<M>): Promise<M | null>
  count(): Promise<number>
}

/**
 * Starts a query from a model class. `fields()` gives these methods the types
 * in `QueryMethods`. A base class knows only the fields that every model has,
 * and its own type of record.
 *
 * A method of a base class returns records of that base class. To return those
 * of the model that it is called on, declare `this`:
 *
 * ```ts
 * static recent<M extends Model>(
 *   this: (abstract new (values: never) => M) & Pick<typeof Model, 'order'>,
 * ): Query<M> {
 *   return this.order('createdAt', 'desc')
 * }
 * ```
 */
export abstract class Queryable {
  static where<M>(
    this: ClassOf<M>,
    filter: Filter<OwnRow> | SQL | undefined,
  ): Query<M, OwnRow> {
    return queryOf(this).where(filter)
  }

  static order<M>(
    this: ClassOf<M>,
    field: keyof OwnRow,
    direction?: Direction,
  ): Query<M, OwnRow> {
    return queryOf(this).order(field, direction)
  }

  static limit<M>(this: ClassOf<M>, count: number): Query<M, OwnRow> {
    return queryOf(this).limit(count)
  }

  static include<M, const Names extends readonly AssociationName<M>[]>(
    this: ClassOf<M>,
    ...names: Names
  ): Query<Included<M, Names>, OwnRow> {
    return queryOf(this).include<Names>(...names)
  }

  static find<M>(this: ClassOf<M>, id: number | string): Promise<M> {
    return queryOf(this).find(id)
  }

  static first<M>(this: ClassOf<M>): Promise<M | null> {
    return queryOf(this).first()
  }

  static count(): Promise<number> {
    return queryOf(this).count()
  }
}

function queryOf<M>(model: ClassOf<M>): Query<M, OwnRow> {
  return new Query(model as unknown as Source)
}
