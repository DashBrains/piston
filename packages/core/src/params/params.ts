import { type Context } from 'hono'
import { routePath } from 'hono/route'
import { type ZodObject, type output } from 'zod'
import {
  type ApplicationForm,
  type FormConstructor,
  type Submission,
  type Submissions,
} from '../forms/index.js'
import { validationMessage } from '../messages/index.js'
import { convertField } from './convert.js'
import { InvalidInput } from './invalid-input.js'
import { messagesByField } from './messages.js'
import {
  type HasInputRules,
  type ModelConstructor,
  type ModelInput,
  type RequestValues,
} from './model-input.js'
import { type Input, readInput } from './read-input.js'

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
  parse<Form extends ApplicationForm>(
    form: FormConstructor<Form>,
  ): Promise<Form>

  /**
   * Returns the named fields, checked by the rules of a model. A class requires
   * what a new record requires. For a record, a field that the request leaves
   * out is absent. Throws `InvalidInput`.
   */
  permit<
    Values extends object,
    Name extends keyof Values & string,
    Rules extends HasInputRules = HasInputRules,
  >(
    model: Rules & (new (values: Values) => object),
    ...fields: [Name, ...Name[]]
  ): Promise<RequestValues<Pick<Values, Name>, Rules>>
  permit<
    Values extends object,
    Name extends keyof Values & string,
    Rules extends HasInputRules = HasInputRules,
  >(
    record: Rules & { update(values: Values): Promise<void> },
    ...fields: [Name, ...Name[]]
  ): Promise<RequestValues<Pick<Values, Name>, Rules>>

  /** Returns the input as the request sent it, without a check. */
  raw(): Promise<UncheckedInput>
}

/**
 * The input of a request. Any other name is the text of a path parameter, such
 * as `params.id` for `/posts/:id`.
 */
export type Params = CheckedInput & Readonly<Record<string, string>>

export function paramsOf(c: Context, submissions?: Submissions): Params {
  const checked = {
    parse: async (schema: ZodObject | FormConstructor) => {
      if (typeof schema !== 'function') return parse(c, schema)

      const shape = schema['~schema']
      const submission = submissions?.start(schema, Object.keys(shape.shape))
      const values = await parse(c, shape, submission)

      return new schema(values as never)
    },
    permit: (model: ModelConstructor | ModelInput, ...fields: string[]) =>
      parse(c, model['~input'](fields), submissions?.start(model, fields)),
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

async function parse(
  c: Context,
  schema: ZodObject,
  submission?: Submission,
): Promise<object> {
  try {
    const input = await readInput(c)

    if (submission) submission.input = input

    return await check(schema, input)
  } catch (error) {
    if (error instanceof InvalidInput) submission?.add(error)

    throw error
  }
}

async function check(schema: ZodObject, input: Input): Promise<object> {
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

  if (!result.success)
    throw new InvalidInput(messagesByField(result.error.issues))

  return result.data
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
