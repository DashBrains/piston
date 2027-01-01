/** HEAD and range rejection have only metadata. For GET, this also identifies
 * which HTTP status to send when R2 leaves the body out. */
export function conditionalStatus(
  headers: Headers,
  object: R2Object,
): 304 | 412 | undefined {
  const { httpEtag, uploaded } = object
  const modified = Math.floor(uploaded.getTime() / 1000)
  const ifMatch = headers.get('if-match')
  const ifNoneMatch = headers.get('if-none-match')

  if (ifMatch !== null) {
    if (!matches(ifMatch, httpEtag, 'strong')) return 412
  } else {
    const unchangedSince = headerSecond(headers.get('if-unmodified-since'))

    if (modified > unchangedSince) return 412
  }

  if (ifNoneMatch !== null) {
    if (matches(ifNoneMatch, httpEtag, 'weak')) return 304
  } else {
    const modifiedSince = headerSecond(headers.get('if-modified-since'))

    if (modified <= modifiedSince) return 304
  }

  return undefined
}

export function canUseRange(ifRange: string, object: R2Object): boolean {
  if (ifRange === object.httpEtag) return true

  return headerSecond(ifRange) === Math.floor(object.uploaded.getTime() / 1000)
}

function matches(
  list: string,
  etag: string,
  strength: 'weak' | 'strong',
): boolean {
  if (list.trim() === '*') return true

  // Commas are allowed inside the quoted tag.
  const tags = list.match(/(?:W\/)?"[^"]*"/g) ?? []

  return tags.some(
    (tag) => (strength === 'weak' ? tag.replace(/^W\//, '') : tag) === etag,
  )
}

function headerSecond(value: string | null): number {
  return value === null ? NaN : Math.floor(Date.parse(value) / 1000)
}
