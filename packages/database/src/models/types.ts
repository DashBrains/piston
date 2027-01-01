import { type InferInsertModel, type InferSelectModel } from 'drizzle-orm'
import { type FieldSet, type PasswordField } from '../fields/index.js'
import { type QueryMethods } from '../queries/index.js'
import {
  type ModelTable,
  type jsonFields,
  type ownFields,
} from '../records/index.js'

type OwnField = (typeof ownFields)[number]

/** Names a property that exists only for TypeScript. */
export declare const updates: unique symbol

/**
 * The values that `update()` takes. Each model has its own, so a base class
 * writes `Updates<this>`.
 */
export type Updates<Model extends { readonly [updates]: unknown }> =
  Model[typeof updates]

/** Shows the resulting fields in an editor in place of the calculation. */
type Show<T> = { [K in keyof T]: T[K] } & {}

export type Row<F extends FieldSet> = InferSelectModel<ModelTable<F>>

/** The fields that an application can set. */
export type Values<F extends FieldSet> = Show<
  InputValues<F, Omit<InferInsertModel<ModelTable<F>>, OwnField>>
>

type InputValues<F extends FieldSet, Insert> = {
  [K in keyof Insert]: K extends keyof F
    ? F[K] extends { readonly '~values': infer Input }
      ? Input | Extract<Insert[K], null | undefined>
      : Insert[K]
    : Insert[K]
}

/** Type-only overrides for fields given to `params.permit()`. */
type RequestFields<F extends FieldSet> = {
  [
    K in keyof F as F[K] extends { readonly '~request': unknown } ? K : never
  ]: F[K] extends { readonly '~request': infer Input } ? Input : never
}

type PasswordNames<F extends FieldSet> = {
  [K in keyof F]: F[K] extends PasswordField<F[K]['_']> ? K : never
}[keyof F]

type AtLeastOne<T> = {
  [K in keyof T]-?: Pick<T, K> & Partial<T>
}[keyof T]

type Authentication<
  F extends FieldSet,
  Names extends keyof F = PasswordNames<F>,
> = [Names] extends [never]
  ? unknown
  : {
      /** Finds a record that matches the other fields and verifies its password. */
      authenticateBy<M>(
        this: abstract new (values: never) => M,
        values: {
          [K in Names]: Record<K, string> &
            Partial<Record<Exclude<Names, K>, never>>
        }[Names] &
          AtLeastOne<Omit<Row<F>, Names>>,
      ): Promise<M | null>
    }

/** What `toJSON()` returns. `Model` itself does not know its fields. */
export type RecordJSON<M extends { readonly [jsonFields]: unknown }> =
  M[typeof jsonFields] extends object
    ? M[typeof jsonFields]
    : Record<string, unknown>

type VisibleFields<F extends FieldSet> = {
  [K in keyof F]: F[K]['isHidden'] extends false ? K : never
}[keyof F]

type JSONFields<F extends FieldSet, R = Row<F>> = {
  [
    K in keyof R as K extends OwnField | VisibleFields<F> ? K : never
  ]: K extends keyof F
    ? F[K] extends { readonly '~json': infer JSON }
      ? JSON | Extract<R[K], null>
      : R[K]
    : R[K]
}

// `any` lets a base class have a constructor of its own.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type BaseClass = abstract new (...args: any) => object

type ModelRecord<
  Base extends BaseClass,
  F extends FieldSet,
  Parents,
> = InstanceType<Base> &
  Parents &
  Show<Omit<Row<F>, OwnField>> & {
    readonly [updates]: Partial<Values<F>>
    readonly [jsonFields]: JSONFields<F>
    readonly '~request'?: RequestFields<F>
  }

/** What `ApplicationModel.fields({ … })` returns for a model to extend. */
export type ModelClass<
  Base extends BaseClass,
  F extends FieldSet,
  Parents,
> = Omit<
  Base,
  | 'prototype'
  | 'fields'
  | 'table'
  | 'create'
  | 'authenticateBy'
  | keyof QueryMethods<Row<F>>
> &
  QueryMethods<Row<F>> &
  Authentication<F> & {
    /**
     * Makes a record without saving it. Fields that the values leave out have
     * their default, or null. `id`, `createdAt` and `updatedAt` are undefined
     * until the first save, although their types do not say so.
     */
    new (values: Values<F>): ModelRecord<Base, F, Parents>
    readonly '~request'?: RequestFields<F>
    /** The Drizzle table, for a query that the model has no method for. */
    readonly table: ModelTable<F>
    /** Saves a new record and returns it. */
    create<M>(this: new (values: Values<F>) => M, values: Values<F>): Promise<M>
  }
