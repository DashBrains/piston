import { type ZodObject, type ZodRawShape, type output, object } from 'zod'

type FormClass = (abstract new (values: never) => ApplicationForm) &
  typeof ApplicationForm

/** Leaves out `fields`, because a second call would drop the first schema. */
type WithFields<Base extends FormClass, Schema extends ZodObject> = Omit<
  Base,
  'prototype' | 'fields' | '~schema'
> & {
  readonly '~schema': Schema
  new (values: output<Schema>): InstanceType<Base> &
    output<Schema> & {
      readonly '~fields': output<Schema>
    }
}

/** Describes input that a controller parses without a model. */
export abstract class ApplicationForm {
  static readonly '~schema'?: ZodObject
  declare readonly '~fields': unknown

  constructor(values: object) {
    const schema = (this.constructor as typeof ApplicationForm)['~schema']

    for (const name of Object.keys(schema?.shape ?? {})) {
      // The class itself can add a method after fields() has checked.
      requireFreeName(name, this, this.constructor.name)

      if (Object.hasOwn(values, name)) {
        Object.defineProperty(this, name, {
          configurable: true,
          enumerable: true,
          value: Reflect.get(values, name),
          writable: true,
        })
      }
    }
  }

  static fields<Base extends FormClass, Shape extends ZodRawShape>(
    this: Base,
    shape: Shape,
  ): WithFields<Base, ZodObject<Shape>>
  static fields<Base extends FormClass, Schema extends ZodObject>(
    this: Base,
    schema: Schema,
  ): WithFields<Base, Schema>
  static fields<Base extends FormClass>(
    this: Base,
    fields: ZodObject | ZodRawShape,
  ): object {
    const schema = isSchema(fields) ? fields : object(fields)

    class WithSchema extends (this as typeof ApplicationForm) {
      static override readonly '~schema' = schema
    }

    for (const name of Object.keys(schema.shape)) {
      requireFreeName(name, WithSchema.prototype, this.name)
    }

    return WithSchema
  }
}

function requireFreeName(name: string, form: object, owner: string): void {
  if (name in form || name === '~fields') {
    throw new Error(
      `A form cannot have a field named ${name}, because ${owner} already uses that name. Rename the field.`,
    )
  }
}

function isSchema(value: ZodObject | ZodRawShape): value is ZodObject {
  return typeof value.safeParseAsync === 'function'
}

/** The constructor and schema that `params.parse()` needs. */
export type FormConstructor<Form extends ApplicationForm = ApplicationForm> =
  (new (values: never) => Form) & { readonly '~schema': ZodObject }
