export type FieldValue = string | number | boolean | Date

export function decimal(input: string): number {
  if (/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(input)) {
    const value = Number(input)

    if (Number.isFinite(value)) return value
  }

  throw new Error('Use a finite decimal number.')
}

export function integer(input: string): number {
  if (/^[+-]?\d+$/.test(input)) {
    const value = Number(input)

    if (Number.isSafeInteger(value)) return value
  }

  throw new Error('Use a safe base-10 integer.')
}

export function literal(value: FieldValue): string {
  if (value instanceof Date) return `new Date('${value.toISOString()}')`
  if (typeof value !== 'string') return String(value)

  const json = JSON.stringify(value)
  const apostrophes = [...value].filter((character) => character === "'").length
  const quotes = [...value].filter((character) => character === '"').length

  if (apostrophes > quotes) return json

  return `'${json
    .slice(1, -1)
    .replace(/\\(["\\])|'/g, (match, escaped: string | undefined) => {
      if (escaped === '"') return '"'

      return match === "'" ? "\\'" : match
    })}'`
}
