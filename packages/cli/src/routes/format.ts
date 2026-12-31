import { styleText } from 'node:util'
import { type RouteEntry } from '@pistonjs/core/routing'

export interface FormatRoutesOptions {
  readonly filter?: string | undefined
  readonly json: boolean
}

interface DisplayRoute {
  readonly method: string
  readonly path: string
  readonly target: string
}

const methodColors: Readonly<
  Record<string, 'cyan' | 'green' | 'yellow' | 'red'>
> = {
  GET: 'cyan',
  POST: 'green',
  PATCH: 'yellow',
  PUT: 'yellow',
  'PATCH|PUT': 'yellow',
  DELETE: 'red',
}

/** Formats drawn routes as aligned lines or as a JSON array. */
export function formatRoutes(
  entries: readonly RouteEntry[],
  { filter, json }: FormatRoutesOptions,
): string {
  if (json) {
    const filtered =
      filter === undefined
        ? entries
        : entries.filter((entry) =>
            matchesFilter(
              `${entry.method} ${entry.path} ${routeTarget(entry)}`,
              filter,
            ),
          )

    return `${JSON.stringify(filtered, null, 2)}\n`
  }

  const allRows = collapseUpdatePairs(entries)

  if (allRows.length === 0) return 'No routes.\n'

  const rows =
    filter === undefined
      ? allRows
      : allRows.filter((row) =>
          matchesFilter(`${row.method} ${row.path} ${row.target}`, filter),
        )

  if (rows.length === 0) return 'No matching routes.\n'

  const methodWidth = Math.max(...rows.map(({ method }) => method.length))
  const pathWidth = Math.max(...rows.map(({ path }) => path.length))

  const lines = rows.map(({ method, path, target }) => {
    const paddedMethod = `${colorMethod(method)}${' '.repeat(methodWidth - method.length)}`

    return `${paddedMethod}  ${path.padEnd(pathWidth)}  ${target}`
  })

  return `${lines.join('\n')}\n`
}

function collapseUpdatePairs(entries: readonly RouteEntry[]): DisplayRoute[] {
  const rows: DisplayRoute[] = []
  const consumed = new Set<number>()

  for (let index = 0; index < entries.length; index += 1) {
    if (consumed.has(index)) continue

    const entry = entries[index]

    if (entry === undefined) continue

    const partnerIndex = findUpdatePartner(entries, index, consumed)

    if (partnerIndex !== undefined) {
      consumed.add(partnerIndex)

      rows.push({
        method: 'PATCH|PUT',
        path: entry.path,
        target: routeTarget(entry),
      })

      continue
    }

    rows.push({
      method: entry.method,
      path: entry.path,
      target: routeTarget(entry),
    })
  }

  return rows
}

function findUpdatePartner(
  entries: readonly RouteEntry[],
  index: number,
  consumed: ReadonlySet<number>,
): number | undefined {
  const entry = entries[index]

  if (
    entry === undefined ||
    !('controller' in entry) ||
    (entry.method !== 'PATCH' && entry.method !== 'PUT')
  ) {
    return undefined
  }

  const partnerMethod = entry.method === 'PATCH' ? 'PUT' : 'PATCH'

  for (let next = index + 1; next < entries.length; next += 1) {
    if (consumed.has(next)) continue

    const candidate = entries[next]

    if (
      candidate === undefined ||
      (candidate.method !== partnerMethod && candidate.method !== 'ALL')
    ) {
      continue
    }

    if (
      candidate.method === partnerMethod &&
      'controller' in candidate &&
      candidate.path === entry.path &&
      candidate.controller === entry.controller &&
      candidate.action === entry.action
    ) {
      return next
    }

    // Stop before another route for the same method so matching order stays true.
    return undefined
  }

  return undefined
}

function routeTarget(route: RouteEntry): string {
  return 'controller' in route
    ? `${route.controller}#${route.action}`
    : (route.handler ?? '(handler)')
}

function matchesFilter(line: string, filter: string): boolean {
  return line.toLowerCase().includes(filter.toLowerCase())
}

function colorMethod(method: string): string {
  const color = methodColors[method]

  return color === undefined ? method : styleText(color, method)
}
