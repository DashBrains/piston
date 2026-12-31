export function callLine(
  prefix: string,
  args: readonly string[],
  suffix = '',
): string[] {
  const inline = `${prefix}(${args.join(', ')})${suffix}`

  if (inline.length <= 80) return [inline]

  const indent = /^[\t ]*/.exec(prefix)?.[0] ?? ''

  return [
    `${prefix}(`,
    ...args.map((arg) => `${indent}  ${arg},`),
    `${indent})${suffix}`,
  ]
}

export function sentenceCase(stem: string): string {
  const words = stem.replaceAll('_', ' ')

  return words.charAt(0).toUpperCase() + words.slice(1)
}
