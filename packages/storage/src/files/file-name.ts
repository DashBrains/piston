import { canOpenInline } from './media-types.js'

const maxNameCharacters = 180

export function fileName(value: string): string {
  const basename = value.split(/[/\\]/).at(-1) ?? ''

  const cleaned = basename
    .replace(/\p{Cc}/gu, '')
    .trim()
    .toWellFormed()

  const shortened = Array.from(cleaned).slice(0, maxNameCharacters).join('')

  return shortened === '' || shortened === '.' || shortened === '..'
    ? 'download'
    : shortened
}

export function disposition(type: string, name: string): string {
  const mode = canOpenInline(type) ? 'inline' : 'attachment'
  const ascii = name.replace(/[^\x20-\x7e]|[%"]/gu, '_')

  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )

  return `${mode}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}
