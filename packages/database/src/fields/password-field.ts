import { type NotNull } from 'drizzle-orm'
import {
  type SQLiteColumnBuilderBase,
  customType,
} from 'drizzle-orm/sqlite-core'
import { type ZodString, custom, string } from 'zod'
import { type FieldEffects } from './effects.js'
import {
  Password,
  pendingPassword,
  pendingText,
  preparePassword,
  savedPassword,
  storedText,
} from './password.js'
import { required, requiredMessage } from './required.js'

const column = customType<{ data: Password; driverData: string }>({
  dataType: () => 'text',
  toDriver: storedText,
  fromDriver: savedPassword,
})

interface Rules {
  readonly min: number
  readonly max: number
  readonly required?: boolean
}

export class PasswordField<B extends SQLiteColumnBuilderBase> {
  declare readonly _: B
  declare readonly '~values': string
  declare readonly '~request': string

  readonly isHidden = true
  readonly isRequiredText = false
  readonly '~effects': FieldEffects
  readonly #rules: Rules

  constructor(rules: Rules) {
    this.#rules = rules
    const schema = this.toZod()

    this['~effects'] = {
      assign: (value) =>
        typeof value === 'string' ? pendingPassword(value) : value,
      value: custom<Password>((value) => value instanceof Password, {
        error: 'Must be text',
      }).superRefine((value, ctx) => {
        const plain = pendingText(value)

        if (plain === undefined) return

        const result = schema.safeParse(plain)

        if (!result.success) {
          for (const { message } of result.error.issues) {
            ctx.addIssue({ code: 'custom', message })
          }
        }
      }),
      prepare: preparePassword,
      json: () => undefined,
      // The row holds all there is, so nothing needs removing.
      key: () => undefined,
      remove: () => Promise.resolve(),
    }
  }

  required(): PasswordField<NotNull<B>> {
    return new PasswordField({ ...this.#rules, required: true })
  }

  min(min: number): PasswordField<B> {
    return new PasswordField({ ...this.#rules, min })
  }

  max(max: number): PasswordField<B> {
    return new PasswordField({ ...this.#rules, max })
  }

  initialValue(): null {
    return null
  }

  toColumn(name: string): ReturnType<typeof column> {
    const built = column(name)

    return this.#rules.required ? built.notNull() : built
  }

  toZod(): ZodString {
    const { min, max } = this.#rules

    const schema = string(requiredMessage)
      .min(min, {
        error: ({ input }) =>
          input === '' && min === 1
            ? required
            : `Must have at least ${characters(min)}`,
      })
      .max(max, `Must have at most ${characters(max)}`)

    // Tells the form builder to hide what the visitor types.
    Object.assign(schema._zod.bag, { password: true })

    return schema
  }
}

function characters(count: number): string {
  return `${count} ${count === 1 ? 'character' : 'characters'}`
}

/** Stores a hash in a text column and always hides the field. */
export function password(): PasswordField<ReturnType<typeof column>> {
  return new PasswordField({ min: 8, max: 128 })
}
