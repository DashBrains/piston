export const databaseBinding = 'DB'
export const defaultDatabase = { type: 'd1' } as const

interface DatabaseBinding {
  readonly type: string
}

/** Adds the default `DB` to a Worker's bindings, or keeps the declared one. */
export function withDatabase<Bindings extends Record<string, DatabaseBinding>>(
  bindings: Bindings | undefined,
): Bindings & { [databaseBinding]: typeof defaultDatabase } {
  const declared = bindings?.[databaseBinding]

  if (declared !== undefined && declared.type !== 'd1') {
    throw new Error('The Worker binding DB must be a D1 database.')
  }

  return { [databaseBinding]: defaultDatabase, ...bindings } as Bindings & {
    [databaseBinding]: typeof defaultDatabase
  }
}
