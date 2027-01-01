import { type EffectFields, type FieldEffects } from '../fields/index.js'

type Values = Readonly<Record<string, unknown>>

/** Returns the values that differ from the earlier ones. */
export function changesBetween(
  before: Values,
  after: Values,
  effects: EffectFields,
): Values {
  return Object.fromEntries(
    Object.entries(after).filter(
      ([field, value]) => !isSame(value, before[field], effects.get(field)),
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
  effects: EffectFields,
): Values {
  const edited = changesBetween(saved, values, effects)

  return Object.fromEntries(
    Object.entries(changesBetween(saved, checked, effects)).filter(([field]) =>
      Object.hasOwn(edited, field),
    ),
  )
}

function isSame(
  value: unknown,
  other: unknown,
  hook: FieldEffects | undefined,
): boolean {
  if (hook !== undefined) {
    const key = hook.key(value)

    if (key !== undefined) return key === hook.key(other)
  }

  return value instanceof Date && other instanceof Date
    ? value.getTime() === other.getTime()
    : value === other
}
