import { eq } from 'drizzle-orm'
import { db } from '../connection/db.js'
import { type FieldSet } from '../fields/index.js'
import { tableName } from './names.js'
import { RecordNotFound } from './record-not-found.js'
import { type ModelTable, buildTable, ownFields } from './table.js'
import { type BaseClass, type ModelClass } from './types.js'

type AnyRow = Record<string, unknown>
type AnyModel = typeof Model
type SavedRow = AnyRow & { id: number }
type RecordState =
  | { kind: 'new' }
  | { kind: 'saved'; row: SavedRow }
  | { kind: 'destroyed'; id: number }

const tables = new WeakMap<AnyModel, ModelTable<FieldSet>>()

/** Holds one row of a table, with the methods that change it. */
export abstract class Model {
  /** Overrides the table name that Piston takes from the class. */
  static readonly tableName?: string

  /** The fields given to `fields()`. A class without fields has none. */
  static readonly definedFields?: FieldSet

  #state: RecordState = { kind: 'new' }

  constructor(values: object = {}) {
    this.#assign(values)
  }

  /** Returns a base class whose records have the given fields. */
  static fields<Base extends BaseClass, F extends FieldSet>(
    this: Base,
    fields: F,
  ): ModelClass<Base, F> {
    const Parent = this as unknown as typeof Model
    const definitions = { ...fields }

    class WithFields extends Parent {
      static readonly definedFields = definitions

      async update(values: object): Promise<void> {
        this.#assign(values)
        await this.save()
      }
    }

    for (const field of Object.keys(definitions)) {
      if (field in WithFields.prototype || isOwnField(field)) {
        throw new Error(
          `A model cannot have a field named ${field}, because every record already has one. Rename the field.`,
        )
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

    if (Object.hasOwn(this, 'definedFields')) {
      throw new Error(
        'A model needs a class of its own. Write "export class Post extends ApplicationModel.fields({ … }) {}".',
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
    this: new (values: never) => M,
    id: number | string,
  ): Promise<M> {
    const model = this as unknown as AnyModel
    const row = await findRow(model, id)

    const values = Object.fromEntries(
      Object.entries(row).filter(([field]) => !isOwnField(field)),
    )

    // The row contains every declared attribute, including required ones.
    const Constructor = this as new (values: object) => M
    const record = new Constructor(structuredClone(values))
    record.#load(row)

    return record
  }

  /** Writes a new record, or the fields that changed since the last save. */
  async save(): Promise<void> {
    const model = this.constructor as AnyModel
    const { table } = model
    const state = this.#state
    const values = structuredClone(this.#values())

    if (state.kind === 'destroyed') {
      throw new RecordNotFound(model.name, state.id)
    }

    if (state.kind === 'new') {
      const [row] = await db()
        .insert(table)
        .values(values as never)
        .returning()

      if (row === undefined) {
        throw new Error(`${model.name} insert did not return a record.`)
      }

      // Drizzle's dynamic column map drops the known ID type from returning().
      this.#loadSaved(row as SavedRow, values)

      return
    }

    const changes = this.#changes(state.row)

    if (Object.keys(changes).length === 0) return

    const { id } = state.row

    const [row] = await db()
      .update(table)
      .set(changes as never)
      .where(eq(table.id, id))
      .returning()

    if (row === undefined) throw new RecordNotFound(model.name, id)

    this.#loadSaved(row as SavedRow, values)
  }

  /** Reads the record again and discards unsaved changes. */
  async reload(): Promise<this> {
    const model = this.constructor as AnyModel
    const id = this.#savedId(model)
    this.#load(await findRow(model, id))

    return this
  }

  async destroy(): Promise<void> {
    const model = this.constructor as AnyModel
    const id = this.#savedId(model)
    const { table } = model

    const [row] = await db()
      .delete(table)
      .where(eq(table.id, id))
      .returning({ id: table.id })

    if (row === undefined) throw new RecordNotFound(model.name, id)

    this.#state = { kind: 'destroyed', id }
  }

  /** Returns the fields and their values, so a controller can send JSON. */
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
    const entries = Object.entries(values)

    for (const [field] of entries) {
      if (!Object.hasOwn(definedFields, field)) {
        throw new Error(`${name} has no field named ${field}.`)
      }
    }

    const record = this as unknown as AnyRow

    for (const [field, value] of entries) {
      if (value !== undefined) record[field] = value
    }
  }

  #load(row: SavedRow): void {
    // A mutable Date on the record must not change the saved snapshot.
    Object.assign(this, structuredClone(row))
    this.#state = { kind: 'saved', row }
  }

  /** Loads what a save returned, and keeps edits made while it ran. */
  #loadSaved(row: SavedRow, sent: AnyRow): void {
    const edits = Object.entries(this.#values()).filter(
      ([field, value]) => !isSame(value, sent[field]),
    )

    this.#load(row)
    Object.assign(this, Object.fromEntries(edits))
  }

  #savedId(model: AnyModel): number {
    const state = this.#state

    if (state.kind === 'new') {
      throw new Error(`${model.name} has not been saved.`)
    }

    if (state.kind === 'destroyed') {
      throw new RecordNotFound(model.name, state.id)
    }

    return state.row.id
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

async function findRow(
  model: AnyModel,
  id: number | string,
): Promise<SavedRow> {
  const { table } = model
  // A URL carries an ID as text. Text that is not a whole number matches no record.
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
