import { eq } from 'drizzle-orm'
import { db } from '../connection/db.js'
import { type FieldSet } from '../fields/index.js'
import { tableName } from './names.js'
import { RecordNotFound } from './record-not-found.js'
import { type ModelTable, buildTable, ownFields } from './table.js'
import { type BaseClass, type ModelClass } from './types.js'

type AnyRow = Record<string, unknown>
type AnyModel = typeof Model

const tables = new WeakMap<AnyModel, ModelTable<FieldSet>>()

let assign: (record: Model, values: object) => void

/** Holds one row of a table, with the methods that change it. */
export abstract class Model {
  /** Overrides the table name that Piston takes from the class. */
  static readonly tableName?: string

  /** The fields given to `fields()`. Undefined on a class without any. */
  static readonly definedFields?: FieldSet

  static {
    assign = (record, values) => record.#assign(values)
  }

  /** The row as the database last returned it. Undefined before a save. */
  #saved: AnyRow | undefined

  constructor(values: object = {}) {
    this.#assign(values)
  }

  /** Returns a base class whose records have the given fields. */
  static fields<Base extends BaseClass, F extends FieldSet>(
    this: Base,
    fields: F,
  ): ModelClass<Base, F> {
    const Parent = this as unknown as new (values?: object) => Model

    for (const field of Object.keys(fields)) {
      if (field in Parent.prototype || isOwnField(field)) {
        throw new Error(
          `A model cannot have a field named ${field}, because every record already has one. Rename the field.`,
        )
      }
    }

    class WithFields extends Parent {
      static readonly definedFields = fields

      // Here and not in Model, where its type could not name the fields.
      async update(values: object): Promise<void> {
        assign(this, values)
        await this.save()
      }
    }

    return WithFields as unknown as ModelClass<Base, F>
  }

  static get table(): ModelTable<FieldSet> {
    const known = tables.get(this)

    if (known) return known

    if (this.definedFields === undefined) {
      throw new Error(
        `${this.name} has no fields. Extend ApplicationModel.fields({ … }) to give it some.`,
      )
    }

    const table = buildTable(
      this.tableName ?? tableName(this.name),
      this.definedFields,
    )

    tables.set(this, table)

    return table
  }

  static async create(values: object): Promise<Model> {
    const record = new (this as unknown as new (values: object) => Model)(
      values,
    )

    await record.save()

    return record
  }

  /** Returns the record with this ID, or throws `RecordNotFound`. */
  static async find<M extends Model>(
    // `any` accepts the constructor of every model.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    this: new (...args: any) => M,
    id: number | string,
  ): Promise<M> {
    const model = this as unknown as AnyModel
    const row = await findRow(model, id)
    const record = new this()
    record.#load(row)

    return record
  }

  /** Writes a new record, or the fields that changed since the last save. */
  async save(): Promise<void> {
    const model = this.constructor as AnyModel
    const { table } = model

    if (this.#saved === undefined) {
      const [row] = await db()
        .insert(table)
        .values(this.#values() as never)
        .returning()

      this.#load(row as AnyRow)

      return
    }

    const changes = this.#changes(this.#saved)

    if (Object.keys(changes).length === 0) return

    const id = this.#saved.id as number

    const [row] = await db()
      .update(table)
      .set(changes as never)
      .where(eq(table.id, id))
      .returning()

    if (row === undefined) throw new RecordNotFound(model.name, id)

    this.#load(row)
  }

  /** Reads the record again and drops the changes that were not saved. */
  async reload(): Promise<this> {
    const { id } = this as unknown as { id: number }
    this.#load(await findRow(this.constructor as AnyModel, id))

    return this
  }

  async destroy(): Promise<void> {
    const { table } = this.constructor as AnyModel
    const { id } = this as unknown as { id: number }
    await db().delete(table).where(eq(table.id, id))
  }

  /** Lists the fields, so a controller can return a record as JSON. */
  toJSON(): Record<string, unknown> {
    const record = this as unknown as AnyRow
    const { definedFields = {} } = this.constructor as AnyModel
    const [id, ...timestamps] = ownFields

    return Object.fromEntries(
      [id, ...Object.keys(definedFields), ...timestamps].map((field) => [
        field,
        record[field],
      ]),
    )
  }

  #assign(values: object): void {
    const { name, definedFields = {} } = this.constructor as AnyModel

    for (const [field, value] of Object.entries(values)) {
      if (!Object.hasOwn(definedFields, field)) {
        throw new Error(`${name} has no field named ${field}.`)
      }

      if (value !== undefined) Object.assign(this, { [field]: value })
    }
  }

  #load(row: AnyRow): void {
    Object.assign(this, row)
    this.#saved = row
  }

  #values(): AnyRow {
    const record = this as unknown as AnyRow
    const { definedFields = {} } = this.constructor as AnyModel

    return Object.fromEntries(
      Object.keys(definedFields).map((field) => [field, record[field]]),
    )
  }

  #changes(saved: AnyRow): AnyRow {
    return Object.fromEntries(
      Object.entries(this.#values()).filter(
        ([field, value]) => value !== undefined && !isSame(value, saved[field]),
      ),
    )
  }
}

async function findRow(model: AnyModel, id: number | string): Promise<AnyRow> {
  const { table } = model
  // A URL carries an ID as text. Any other text cannot match a record.
  const number = /^\d+$/.test(String(id)) ? Number(id) : NaN

  if (Number.isSafeInteger(number)) {
    const [row] = await db().select().from(table).where(eq(table.id, number))

    if (row !== undefined) return row
  }

  throw new RecordNotFound(model.name, id)
}

function isOwnField(field: string): boolean {
  return (ownFields as readonly string[]).includes(field)
}

function isSame(value: unknown, saved: unknown): boolean {
  return value instanceof Date && saved instanceof Date
    ? value.getTime() === saved.getTime()
    : value === saved
}
