type Values = Readonly<Record<string, unknown>>

/** Returns the values that differ from the earlier ones. */
export function changesBetween(before: Values, after: Values): Values {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([field, value]) => !isSame(value, before[field]),
    ),
  )
}

/**
 * Returns the checked values of the fields that differ from the saved row. A
 * check that changes its value, such as a hash, must not run again on a field
 * that nobody edited.
 */
export function editsToSave(
  saved: Values,
  values: Values,
  checked: Values,
): Values {
  const edited = changesBetween(saved, values)

  return Object.fromEntries(
    Object.entries(changesBetween(saved, checked)).filter(([field]) =>
      Object.hasOwn(edited, field),
    ),
  )
}

function isSame(value: unknown, other: unknown): boolean {
  return value instanceof Date && other instanceof Date
    ? value.getTime() === other.getTime()
    : value === other
}
