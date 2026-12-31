/** What a record and a request say about a value that is missing. */
export const required = 'Required'

/** Gives a Zod type that message for null and for a value left out. */
export const requiredMessage = {
  error: ({ input }: { readonly input?: unknown }): string | undefined =>
    input === undefined || input === null ? required : undefined,
}
