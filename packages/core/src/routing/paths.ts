function refuse(path: string, problem: string): never {
  throw new Error(`The path ${JSON.stringify(path)} ${problem}`)
}

/** Refuses what no route can match and returns the path without its first "/". */
function relativePath(path: string, example: string): string {
  if (/^[\s/]*$/.test(path)) {
    refuse(path, `cannot be empty. Pass one such as "${example}".`)
  }

  if (path.includes('//')) {
    refuse(path, 'cannot contain empty segments ("//").')
  }

  return path.replace(/^\//, '')
}

/** Checks the prefix of `r.scope()`. */
export function scopePath(path: string): string {
  const relative = relativePath(path, '/admin')

  if (relative.endsWith('/')) refuse(path, 'cannot end with "/".')
  if (/[\s#]/.test(path)) refuse(path, 'cannot contain spaces or "#".')

  if (relative.split('/').some((part) => ['*', '.', '..'].includes(part))) {
    refuse(path, 'cannot contain "*", "." or "..".')
  }

  return relative
}

/** Checks the `path` option of `r.resources()`. */
export function resourcePath(path: string): string {
  const segment = relativePath(path, 'products')

  if (segment.includes('/')) {
    refuse(path, 'must be a single segment. Use r.scope() for a prefix.')
  }

  // The parameter of nested routes is named after a word in this segment.
  if (/[:*?#\s]/.test(segment) || !/[^._-]/.test(segment)) {
    refuse(path, 'must be a plain word such as "products".')
  }

  return segment
}
