export function sentenceCase(stem: string): string {
  const words = stem.replaceAll('_', ' ')

  return words.charAt(0).toUpperCase() + words.slice(1)
}
