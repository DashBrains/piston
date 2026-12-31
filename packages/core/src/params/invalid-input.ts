type InputErrors = Readonly<Record<string, readonly string[]>>

/**
 * The request holds input that a schema or a model does not accept. `errors`
 * has the messages of each field, as `RecordInvalid` does. A nested field has a
 * key such as `address.city` or `tags.0`. The key `base` holds what is wrong
 * with the input as a whole.
 */
export class InvalidInput extends Error {
  override readonly name = 'InvalidInput'

  constructor(readonly errors: InputErrors) {
    const fields = Object.entries(errors).map(
      ([field, messages]) => `${field}: ${messages.join(', ')}`,
    )

    super(`The input is invalid. ${fields.join('. ')}.`)
  }
}
