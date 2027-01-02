import { eq } from 'drizzle-orm'
import { type ZodObject } from 'zod'
import {
  type Definitions,
  type FieldsOf,
  type Parents,
  type ParentsOf,
  attachChildren,
  defineParents,
  deleteRecord,
  includedNames,
  loadAssociations,
  loadedNames,
  readDefinitions,
} from '../associations/index.js'
import { runQuery } from '../connection/index.js'
import { type FieldSet, PasswordField, effectFields } from '../fields/index.js'
import { Queryable } from '../queries/index.js'
import {
  type ModelTable,
  RecordNotFound,
  isOwnField,
  type jsonFields,
  loadRow,
  ownFields,
  tableOf,
} from '../records/index.js'
import { inputSchema, nameRecord } from '../validations/index.js'
import { authenticator } from './authenticate-by.js'
import { changesBetween } from './changes.js'
import {
  type BaseClass,
  type ModelClass,
  type RecordJSON,
  type Updates,
  type updates,
} from './types.js'
import { saveRecord } from './save-record.js'
import {
  type SignedTokenOptions,
  findSignedRecord,
  signRecord,
} from './signed-token.js'
import { snapshot } from './snapshots.js'
import { type SavedRow } from './write-row.js'

type AnyRow = Record<string, unknown>
type AnyModel = typeof Model
type RecordState =
  | { kind: 'new' }
  | { kind: 'saved'; row: SavedRow }
  | { kind: 'destroyed'; id: number }

/** Holds one row of a table, with the methods that change it. */
export abstract class Model extends Queryable {
  /** Overrides the table name that Piston takes from the class. */
  static readonly tableName?: string

  /** The fields given to `fields()`. A class without fields has none. */
  static readonly definedFields?: FieldSet

  /** The parents given to `fields()`, by name. */
  static readonly definedParents?: Parents

  /** Undefined until the first save, although the type does not say so. */
  declare readonly id: number
  declare readonly createdAt: Date
  declare readonly updatedAt: Date

  /** Exists only for TypeScript. See `Updates`. */
  declare readonly [updates]: unknown

  /** Exists only for TypeScript. See `RecordJSON`. */
  declare readonly [jsonFields]: unknown

  #state: RecordState = { kind: 'new' }
  #running: Promise<unknown> | undefined

  constructor(values: object = {}) {
    super()
    this.#hideFields()
    this.#assign(values)
    this.#fillIn()
  }

  /** Returns a base class whose records have the given fields. */
  static fields<Base extends BaseClass, D extends Definitions>(
    this: Base,
    definitions: D,
  ): ModelClass<Base, FieldsOf<D>, ParentsOf<D>> {
    const Parent = this as unknown as typeof Model
    const { fields, parents } = readDefinitions(definitions)

    class WithFields extends Parent {
      static readonly definedFields = fields
      static readonly definedParents = parents
    }

    for (const field of [...Object.keys(fields), ...Object.keys(parents)]) {
      if (field in WithFields.prototype || isOwnField(field)) {
        throw new Error(
          `A model cannot have a field named ${field}, because every record already has one. Rename the field.`,
        )
      }
    }

    defineParents(WithFields.prototype, parents)

    const passwords = Object.keys(fields).filter(
      (name) => fields[name] instanceof PasswordField,
    )

    if (passwords.length > 0) {
      Object.defineProperty(WithFields, 'authenticateBy', {
        configurable: true,
        writable: true,
        value: authenticator(passwords),
      })
    }

    return WithFields as unknown as ModelClass<Base, FieldsOf<D>, ParentsOf<D>>
  }

  static get table(): ModelTable<FieldSet> {
    return tableOf(this)
  }

  /**
   * The rules of a new record for `permit()` in controllers. The core
   * package does not import this one, so they agree on this name.
   */
  static '~input'(
    fields: readonly string[] = Object.keys(this.definedFields ?? {}),
  ): ZodObject {
    return inputSchema(this, fields, 'new')
  }

  /** Fields that a form may accept but must never echo. */
  static '~hidden'(): readonly string[] {
    return Object.entries(this.definedFields ?? {})
      .filter(([, field]) => field.isHidden)
      .map(([name]) => name)
  }

  static async create(values: object): Promise<Model> {
    const record = new (this as unknown as new (values: object) => Model)(
      values,
    )

    await record.save()

    return record
  }

  /** Finds the current record for a token, or returns null for an invalid token. */
  static findBySignedToken<M>(
    this: abstract new (values: never) => M,
    purpose: string,
    token: unknown,
  ): Promise<M | null> {
    return findSignedRecord(
      this as unknown as AnyModel,
      purpose,
      token,
    ) as Promise<M | null>
  }

  static [loadRow](row: SavedRow): Model {
    const values = Object.fromEntries(
      Object.entries(row).filter(([field]) => !isOwnField(field)),
    )

    // The row holds every field, including the required ones.
    const Constructor = this as unknown as new (values: object) => Model

    const record = new Constructor(
      snapshot(values, effectFields(this.definedFields)),
    )

    record.#load(row)

    return record
  }

  /** The rules of a change to this record. See the static method. */
  '~input'(fields?: readonly string[]): ZodObject {
    const model = this.constructor as AnyModel

    return inputSchema(
      model,
      fields ?? Object.keys(model.definedFields ?? {}),
      'change',
    )
  }

  /**
   * Changes the given fields and saves the record. To add to it in a base
   * class, write `override async update(values: Updates<this>)`, which keeps the
   * types of each model's fields.
   */
  async update(values: Updates<this>): Promise<void> {
    this.#assign(values as object)
    await this.save()
  }

  /**
   * Writes a new record, or the fields that changed since the last save. A
   * second call waits for the first, so a new record is inserted once.
   */
  save(): Promise<void> {
    return this.#inTurn(() => nameRecord(this, this.#save()))
  }

  /** Signs a token against the record's current saved values. */
  async signedToken(
    purpose: string,
    options: SignedTokenOptions<keyof Updates<this> & string>,
  ): Promise<string> {
    const model = this.constructor as AnyModel

    if (this.#state.kind === 'new') {
      throw new Error(
        `${model.name} has not been saved. Save the record before calling signedToken().`,
      )
    }

    return signRecord(model, this.#savedId(model), purpose, options)
  }

  /**
   * Reads the record and its included associations again, and discards the
   * unsaved changes made before this call.
   */
  async reload(): Promise<this> {
    const discarded = snapshot(this.#values(), this.#effects())
    await this.#inTurn(() => this.#reload(discarded))

    return this
  }

  /**
   * Deletes the record, with the children whose `hasMany()` says so. Throws
   * `RecordHasChildren` when others remain.
   */
  destroy(): Promise<void> {
    return this.#inTurn(() => this.#destroy())
  }

  /**
   * Returns the fields and the included associations, so a controller can send
   * JSON.
   */
  toJSON(): RecordJSON<this> {
    const record = this as unknown as AnyRow
    const model = this.constructor as AnyModel
    const [id, ...timestamps] = ownFields

    const visible = Object.entries(model.definedFields ?? {})
      .filter(([, field]) => !field.isHidden)
      .map(([name]) => name)

    const names = [id, ...visible, ...timestamps, ...loadedNames(model, this)]

    const effects = this.#effects()

    return Object.fromEntries(
      names.map((name) => {
        const json = effects.get(name)?.json
        const value = record[name]

        return [name, json === undefined ? value : json(value)]
      }),
    ) as RecordJSON<this>
  }

  /**
   * Finishes one save, reload or destroy before the next one starts. An answer
   * that arrives late would otherwise undo what a later call did. Without one
   * to wait for, it starts at once, before the caller can edit the record.
   *
   * Waiting callers observe a separate promise instead of `Promise.allSettled`
   * on `run()`, because a second reaction on the running promise drops the
   * caller's async stack frames in V8.
   */
  async #inTurn(run: () => Promise<void>): Promise<void> {
    while (this.#running !== undefined) await this.#running

    const { promise, resolve } = Promise.withResolvers<void>()
    this.#running = promise

    try {
      await run()
    } finally {
      this.#running = undefined
      resolve()
    }
  }

  async #save(): Promise<void> {
    this.#requireExisting()

    const model = this.constructor as AnyModel
    const effects = this.#effects()
    const values = snapshot(this.#values(), effects)
    const saved = this.#state.kind === 'saved' ? this.#state.row : undefined
    const row = await saveRecord(model, saved, values, effects)

    this.#loadSaved(row, values)
  }

  async #reload(discarded: AnyRow): Promise<void> {
    const model = this.constructor as AnyModel
    const id = this.#savedId(model)
    const { table } = model
    const names = includedNames(model, this)

    const [row] = await runQuery(model, (database) =>
      database.select().from(table).where(eq(table.id, id)),
    )

    if (row === undefined) throw new RecordNotFound(model.name, id)

    const edits = this.#editsSince(discarded)
    this.#load(row as SavedRow)
    Object.assign(this, edits)
    await loadAssociations(model, [this], names)
  }

  async #destroy(): Promise<void> {
    const model = this.constructor as AnyModel
    const id = this.#savedId(model)
    await deleteRecord(model, id)

    this.#state = { kind: 'destroyed', id }
  }

  /** Keeps hidden fields out of copies such as `{ ...user }` and of logs. */
  #hideFields(): void {
    const { definedFields = {} } = this.constructor as AnyModel

    for (const [field, { isHidden }] of Object.entries(definedFields)) {
      if (!isHidden) continue

      Object.defineProperty(this, field, {
        configurable: true,
        enumerable: false,
        value: undefined,
        writable: true,
      })
    }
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
      if (value === undefined) continue

      const hook = definedFields[field]?.['~effects']
      record[field] = hook === undefined ? value : hook.assign(value)
    }
  }

  /** Gives the fields that nobody set their default, or null. */
  #fillIn(): void {
    const record = this as unknown as AnyRow
    const { definedFields = {} } = this.constructor as AnyModel

    for (const [field, definition] of Object.entries(definedFields)) {
      if (record[field] === undefined) {
        record[field] = definition.initialValue()
      }
    }
  }

  #load(row: SavedRow): void {
    // A mutable Date on the record must not change the saved snapshot.
    Object.assign(this, snapshot(row, this.#effects()))
    this.#state = { kind: 'saved', row }
    attachChildren(this.constructor as AnyModel, this, row.id)
  }

  /** Loads what a save returned, and keeps edits made while it ran. */
  #loadSaved(row: SavedRow, sent: AnyRow): void {
    const edits = changesBetween(sent, this.#values(), this.#effects())
    this.#load(row)
    Object.assign(this, edits)
  }

  /** A save can change a value too, but only an edit differs from the row. */
  #editsSince(earlier: AnyRow): AnyRow {
    const saved = this.#state.kind === 'saved' ? this.#state.row : {}
    const effects = this.#effects()
    const unsaved = changesBetween(saved, this.#values(), effects)

    return changesBetween(earlier, { ...earlier, ...unsaved }, effects)
  }

  #savedId(model: AnyModel): number {
    this.#requireExisting()
    const state = this.#state

    if (state.kind !== 'saved') {
      throw new Error(`${model.name} has not been saved.`)
    }

    return state.row.id
  }

  #requireExisting(): void {
    if (this.#state.kind !== 'destroyed') return

    throw new RecordNotFound(this.constructor.name, this.#state.id)
  }

  #effects() {
    return effectFields((this.constructor as AnyModel).definedFields)
  }

  #values(): AnyRow {
    const record = this as unknown as AnyRow
    const { definedFields = {} } = this.constructor as AnyModel

    return Object.fromEntries(
      Object.keys(definedFields).map((field) => [field, record[field]]),
    )
  }
}
