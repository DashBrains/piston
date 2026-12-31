/** The names that applications use without an import, by package. */
export const namesByPackage: Readonly<Record<string, readonly string[]>> = {
  '@pistonjs/core': ['Controller', 'routes'],
  '@pistonjs/database': [
    'Model',
    'RecordHasChildren',
    'RecordInvalid',
    'RecordNotFound',
    'db',
    'string',
    'text',
    'integer',
    'float',
    'boolean',
    'datetime',
    'belongsTo',
    'hasMany',
  ],
}

/** Reserved in every application, so adding a package breaks no class name. */
export const reservedPistonNames = new Set(Object.values(namesByPackage).flat())

export function namesFor(
  packages: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  return new Map(
    Object.entries(namesByPackage)
      .filter(([name]) => packages.has(name))
      .flatMap(([from, names]) => names.map((name) => [name, from])),
  )
}
