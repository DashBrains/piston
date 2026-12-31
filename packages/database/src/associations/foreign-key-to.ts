import { type Source, foreignKeyOf } from '../records/index.js'

/** Finds the child's field that holds the ID of this parent. */
export function foreignKeyTo(parent: Source, child: Source): string {
  const names = Object.entries(child.definedParents ?? {})
    .filter(([, { model }]) => model() === parent)
    .map(([name]) => name)

  const [name] = names

  if (name === undefined) {
    throw new Error(
      `${parent.name} has many ${child.name} records, but ${child.name} does not belong to it. Add belongsTo(() => ${parent.name}) to the fields of ${child.name}.`,
    )
  }

  if (names.length > 1) {
    throw new Error(
      `${child.name} belongs to ${parent.name} as ${names.join(' and ')}, so hasMany() cannot choose. Query ${child.name} by one of those fields.`,
    )
  }

  return foreignKeyOf(name)
}
