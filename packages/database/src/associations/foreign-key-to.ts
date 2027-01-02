import { type Source, foreignKeyOf } from '../records/index.js'

/** The names under which a child belongs to this parent. */
export function parentNames(child: Source, parent: Source): string[] {
  return Object.entries(child.definedParents ?? {})
    .filter(([, { model }]) => model() === parent)
    .map(([name]) => name)
}

/**
 * Finds the child's field that holds the ID of this parent. `by` chooses one
 * when the child belongs to the parent under several names.
 */
export function foreignKeyTo(
  parent: Source,
  child: Source,
  by: string | undefined,
): string {
  const names = parentNames(child, parent)

  if (by !== undefined) {
    if (names.includes(by)) return foreignKeyOf(by)

    throw new Error(
      `${parent.name} has many ${child.name} records by ${by}, but ${child.name} does not belong to it under that name. Add ${by}: belongsTo(() => ${parent.name}) to the fields of ${child.name}.`,
    )
  }

  const [name] = names

  if (name === undefined) {
    throw new Error(
      `${parent.name} has many ${child.name} records, but ${child.name} does not belong to it. Add belongsTo(() => ${parent.name}) to the fields of ${child.name}.`,
    )
  }

  if (names.length > 1) {
    throw new Error(
      `${child.name} belongs to ${parent.name} as ${names.join(' and ')}, so hasMany() cannot choose. Add { by: '${name}' } or one of the others to it.`,
    )
  }

  return foreignKeyOf(name)
}
