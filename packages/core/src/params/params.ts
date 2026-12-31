import { type Context } from 'hono'
import { routePath } from 'hono/route'
import { type ZodError, type ZodObject, type output } from 'zod'
import { convertField } from './convert.js'
import { InvalidInput } from './invalid-input.js'
import { validationMessage } from './messages.js'
import { readInput } from './read-input.js'

/**
 * What `permit()` needs from a model class or a record. The class answers with
 * the rules of a new record, and a record with those of a change to it. The name
 * is a text, because this package and the one with the models do not import each
 * other and so cannot share a symbol.
 */
interface HasInputRules {
  '~input'(fields: readonly string[]): ZodObject
}

/** Exists only for TypeScript. See `UncheckedInput`. */
declare const unchecked: unique symbol

/**
 * Input that nothing has checked. TypeScript accepts a plain
 * `Record<string, unknown>` for a type whose fields are all optional, such as
 * the filter of `where()`. It rejects one with a property that the other lacks.
 */
export type UncheckedInput = Record<string, unknown> & {
  readonly [unchecked]?: never
}

interface CheckedInput {
  /**
   * Returns the input that a Zod object schema describes, with its types and
   * defaults. Names that the schema does not have are dropped. The path wins
   * over the body, and the body over the query. Throws `InvalidInput`.
   */
  parse<Schema extends ZodObject>(schema: Schema): Promise<output<Schema>>

  /**
   * Returns the named fields, checked by the rules of a model. For a class they
   * are what `create()` takes, and it requires what a new record requires. For a
   * record they are what `update()` takes, and a field that the request leaves
   * out is absent. Throws `InvalidInput`.
   */
  permit<Values extends object, Name extends keyof Values & string>(
    model: HasInputRules & (new (values: Values) => object),
    ...fields: [Name, ...Name[]]
  ): Promise<Pick<Values, Name>>
  permit<Values extends object, Name extends keyof Values & string>(
    record: HasInputRules & { update(values: Values): Promise<void> },
    ...fields: [Name, ...Name[]]
  ): Promise<Pick<Values, Name>>

  /** Returns the input as the request sent it, without a check. */
  raw(): Promise<UncheckedInput>
}

/**
 * The input of a request. Any other name is the text of a path parameter, such
 * as `params.id` for `/posts/:id`.
 */
export type Params = CheckedInput & Readonly<Record<string, string>>

export function paramsOf(c: Context): Params {
  const checked = {
    parse: (schema: ZodObject) => parse(c, schema),
    permit: (model: HasInputRules, ...fields: string[]) =>
      parse(c, model['~input'](fields)),
    raw: async () => {
      const input = await readInput(c)

      return Object.fromEntries(
        [...input].map(([name, { value }]) => [name, value]),
      )
    },
  }

  return new Proxy(checked, {
    get: (target, name, receiver) =>
      typeof name === 'symbol' || Object.hasOwn(target, name)
        ? Reflect.get(target, name, receiver)
        : pathParameter(c, name),
  }) as unknown as Params
}

async function parse(c: Context, schema: ZodObject): Promise<object> {
  const input = await readInput(c)
  // Without a prototype, a field named constructor is absent when not sent.
  const values: Record<string, unknown> = Object.create(null)

  for (const [name, type] of Object.entries(schema.shape)) {
    const sent = input.get(name)

    if (sent === undefined) continue

    const value = await convertField(type, sent.value, sent.source)

    if (value !== undefined) values[name] = value
  }

  const result = await schema.safeParseAsync(values, {
    error: validationMessage,
  })

  if (!result.success) throw new InvalidInput(messagesByField(result.error))

  return result.data
}

function messagesByField(error: ZodError): Record<string, string[]> {
  const issues = Map.groupBy(
    error.issues,
    ({ path }) => path.map(String).join('.') || 'base',
  )

  return Object.fromEntries(
    [...issues].map(([field, list]) => [
      field,
      list.map(({ message }) => message),
    ]),
  )
}

function pathParameter(c: Context, name: string): string {
  const value = c.req.param(name)

  if (value === undefined) {
    throw new Error(
      `The route ${routePath(c)} has no parameter named ${name}. Use params.parse() or params.permit() for the query and the body.`,
    )
  }

  return value
}
