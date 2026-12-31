import { type InferInsertModel, type InferSelectModel } from 'drizzle-orm'
import { type FieldSet } from '../fields/index.js'
import { type ModelTable, type ownFields } from './table.js'

type OwnField = (typeof ownFields)[number]

/** Shows the resulting fields in an editor in place of the calculation. */
type Show<T> = { [K in keyof T]: T[K] } & {}

export type Row<F extends FieldSet> = InferSelectModel<ModelTable<F>>

/** The fields that an application can set. */
export type Values<F extends FieldSet> = Show<
  Omit<InferInsertModel<ModelTable<F>>, OwnField>
>

// `any` lets a base class have a constructor of its own.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BaseClass = abstract new (...args: any) => object

type ModelRecord<
  Base extends BaseClass,
  F extends FieldSet,
> = InstanceType<Base> &
  Show<Omit<Row<F>, OwnField>> &
  Readonly<Pick<Row<F>, OwnField>> & {
    /** Changes the given fields and saves the record. */
    update(values: Partial<Values<F>>): Promise<void>
  }

/** What `ApplicationModel.fields({ … })` returns for a model to extend. */
export type ModelClass<Base extends BaseClass, F extends FieldSet> = Omit<
  Base,
  'prototype' | 'fields' | 'table' | 'create'
> & {
  new (values: Values<F>): ModelRecord<Base, F>
  /** The Drizzle table, for a query that the model has no method for. */
  readonly table: ModelTable<F>
  /** Saves a new record and returns it. */
  create<M>(this: new (values: Values<F>) => M, values: Values<F>): Promise<M>
}
