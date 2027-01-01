export interface FieldIssue {
  readonly path: readonly PropertyKey[]
  readonly message: string
}

export function messagesByField(
  issues: readonly FieldIssue[],
): Record<string, string[]> {
  const byField = Map.groupBy(
    issues,
    ({ path }) => path.map(String).join('.') || 'base',
  )

  return Object.fromEntries(
    [...byField].map(([field, list]) => [
      field,
      list.map(({ message }) => message),
    ]),
  )
}
