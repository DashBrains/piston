function refuse(path: string, problem: string): never {
  throw new Error(`The path ${JSON.stringify(path)} ${problem}`)
}

/** A path without the bodies of its constraints, such as `{[0-9]{2}}`. */
function withoutConstraints(path: string): string {
  return path.replace(/\{(?:[^{}]|\{[^{}]*\})*\}/g, '')
}

/** Checks the prefix of `r.scope()` and returns it without its first "/". */
export function scopePath(path: string): string {
  const literal = withoutConstraints(path)

  if (/^[\s/]*$/.test(path)) {
    refuse(path, 'cannot be empty. Pass a prefix such as "/admin".')
  }

  if (literal.includes('//')) {
    refuse(path, 'cannot contain empty segments ("//").')
  }

  if (literal.endsWith('/')) refuse(path, 'cannot end with "/".')

  if (/[\s#?*]/.test(literal)) {
    refuse(path, 'cannot contain spaces, "#", "?" or "*".')
  }

  if (literal.split('/').some((part) => part === '.' || part === '..')) {
    refuse(path, 'cannot contain "." or "..".')
  }

  return path.replace(/^\//, '')
}

/** Checks the `path` option of `r.resources()`. */
export function resourcePath(path: string): string {
  const segment = path.replace(/^\//, '')

  if (segment.includes('/')) {
    refuse(path, 'must be a single segment. Use r.scope() for a prefix.')
  }

  // The parameter of nested routes is named after this segment.
  if (!/^[a-z0-9_-]*[a-z][a-z0-9_-]*$/i.test(segment)) {
    refuse(path, 'must be a plain word such as "products".')
  }

  return segment
}

/** Hono keeps only one value for two parameters with the same name. */
export function requireUniqueParameters(path: string): void {
  const names = new Set<string>()

  for (const [parameter] of withoutConstraints(path).matchAll(/:[^/?]+/g)) {
    if (names.has(parameter)) {
      throw new Error(
        `The route ${path} has two parameters named ${parameter}. Rename one of them.`,
      )
    }

    names.add(parameter)
  }
}
