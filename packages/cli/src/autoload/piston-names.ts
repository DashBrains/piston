/** The values that applications use without an import, by package. */
export const namesByPackage: Readonly<Record<string, readonly string[]>> = {
  '@pistonjs/core': [
    'ApplicationError',
    'ApplicationForm',
    'Controller',
    'InvalidInput',
    'RouteNotFound',
    'pathTo',
    'routes',
  ],
  '@pistonjs/jobs': ['Job', 'enqueueJob', 'schedule'],
  '@pistonjs/objects': ['Channel', 'DurableObject'],
  '@pistonjs/database': [
    'MigrationFailed',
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

interface TypeParameters {
  readonly parameters: string
  readonly arguments: string
}

/** A global type alias forwards the package type's parameters and defaults. */
const typesByPackage: Readonly<
  Record<string, Readonly<Record<string, TypeParameters>>>
> = {
  '@pistonjs/core': {
    Before: { parameters: '<C extends Controller = never>', arguments: '<C>' },
    Form: { parameters: '<Subject>', arguments: '<Subject>' },
  },
  '@pistonjs/database': {
    Query: { parameters: '<M, Row = M>', arguments: '<M, Row>' },
    Updates: { parameters: '<M extends Model>', arguments: '<M>' },
  },
  '@pistonjs/jobs': {
    JobFailure: { parameters: '', arguments: '' },
  },
}

/** Reserved in every application, so adding a package breaks no class name. */
export const reservedPistonNames = new Set([
  'RegisteredObject',
  ...Object.values(namesByPackage).flat(),
  ...Object.values(typesByPackage).flatMap((types) => Object.keys(types)),
])

export function namesFor(
  packages: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const names = new Map(
    Object.entries(namesByPackage)
      .filter(([name]) => packages.has(name))
      .flatMap(([from, names]) => names.map((name) => [name, from])),
  )

  // The registry keeps its records in D1.
  if (packages.has('@pistonjs/database') && packages.has('@pistonjs/objects'))
    names.set('RegisteredObject', '@pistonjs/objects/registry')

  return names
}

export function typeDeclarationsFor(packages: ReadonlySet<string>): string[] {
  return Object.entries(typesByPackage)
    .filter(([from]) => packages.has(from))
    .flatMap(([from, types]) =>
      Object.entries(types).map(
        ([name, type]) =>
          `  type ${name}${type.parameters} = import('${from}').${name}${type.arguments}`,
      ),
    )
}
