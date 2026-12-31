/** What is wrong with each field, in the shape of Zod's `fieldErrors`. */
export type FieldErrors = Readonly<Record<string, readonly string[]>>

/** A record broke the rules of its fields, so nothing was saved. */
export class RecordInvalid extends Error {
  override readonly name = 'RecordInvalid'

  constructor(
    readonly model: string,
    readonly errors: FieldErrors,
    options?: ErrorOptions,
  ) {
    const fields = Object.entries(errors).map(
      ([field, messages]) => `${field}: ${messages.join(', ')}`,
    )

    super(`${model} is invalid. ${fields.join('. ')}.`, options)
  }
}
