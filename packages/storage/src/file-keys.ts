const identifier = '[a-zA-Z0-9_-]+'

const uuid =
  '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}'

const databaseName = new RegExp(`^${identifier}$`)

const publicPath = new RegExp(
  `^(?:objects/([0-9a-f]{64})/)?(${identifier}/${identifier}/${uuid})$`,
)

export function objectPrefix(objectId: string): string {
  return `objects/${objectId}/`
}

export function filePrefix({
  objectId,
  table,
  column,
  visibility,
}: {
  readonly objectId: string | undefined
  readonly table: string
  readonly column: string
  readonly visibility: 'files' | 'public'
}): string {
  if (!databaseName.test(table) || !databaseName.test(column)) {
    throw new Error(
      'File fields need table and column names with only letters, digits, underscores or hyphens.',
    )
  }

  const scope = objectId === undefined ? '' : objectPrefix(objectId)

  return `${scope}${visibility}/${table}/${column}/`
}

export function keyForPublicPath(path: string): string | undefined {
  const [, id, rest] = publicPath.exec(path) ?? []

  if (rest === undefined) return undefined

  const scope = id === undefined ? '' : objectPrefix(id)

  return `${scope}public/${rest}`
}

export function pathForPublicKey(key: string): string | undefined {
  const path = key.replace(/^(objects\/[0-9a-f]{64}\/)?public\//, '$1')

  return keyForPublicPath(path) === key ? path : undefined
}
