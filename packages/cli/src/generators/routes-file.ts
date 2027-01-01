import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type ESTree, parseSync } from 'vite'
import { readTarget } from '../file-writes.js'
import { literal } from './field-values.js'
import {
  hasPublicMiddleware,
  mentionsPublicMiddleware,
} from './route-middleware.js'
import { type GeneratedFile } from './writer.js'

const file = 'config/routes.ts'

export type RouteAddition =
  | { readonly method: 'use'; readonly middleware: 'publicFiles' }
  | { readonly method: 'resources'; readonly controller: string }
  | {
      readonly method: 'get' | 'post' | 'patch' | 'delete'
      readonly path: string
      readonly controller: string
      readonly action: string
    }

interface RouteEdit {
  readonly file?: GeneratedFile
  readonly warning?: string
}

/** Plans route registrations in a conventional Piston route callback. */
export async function planRoutes(
  root: string,
  additions: readonly RouteAddition[],
): Promise<RouteEdit | undefined> {
  if (additions.length === 0) return undefined

  return addRoutes(await readTarget(root, file), additions)
}

function routeArgs(addition: RouteAddition): readonly string[] {
  if (addition.method === 'use') return [`${addition.middleware}()`]

  return addition.method === 'resources'
    ? [addition.controller]
    : [literal(addition.path), addition.controller, literal(addition.action)]
}

function addRoutes(
  source: string | undefined,
  additions: readonly RouteAddition[],
): RouteEdit {
  const warnings = (router: string): string =>
    additions
      .map((addition) => `Add ${inlineRoute(router, addition)} to ${file}.`)
      .join('\n')

  const warning = warnings('r')

  if (source === undefined) return { warning }

  const { program, errors, comments } = parseSync(file, source)

  if (errors.length > 0) return { warning }

  const exported = program.body.find(
    (node) => node.type === 'ExportDefaultDeclaration',
  )

  const routes = exported?.declaration

  if (
    routes?.type !== 'CallExpression' ||
    routes.callee.type !== 'Identifier' ||
    routes.callee.name !== 'routes'
  ) {
    return { warning }
  }

  const [draw] = routes.arguments

  if (
    draw?.type !== 'ArrowFunctionExpression' &&
    draw?.type !== 'FunctionExpression'
  )
    return { warning }

  const [router] = draw.params

  if (router?.type !== 'Identifier' || router.name === 'this')
    return { warning }

  const { body } = draw

  if (body === null) return { warning }

  const middleware = additions.find((addition) => addition.method === 'use')

  const restPending = additions.filter(
    (addition) =>
      addition.method !== 'use' && !hasRoute(body, router.name, addition),
  )

  const firstStatement = body.type === 'BlockStatement' ? body.body[0] : body

  const joinsPreviousLine =
    firstStatement !== undefined && joinsPrevious(source, firstStatement)

  const needsMiddleware =
    middleware !== undefined &&
    !hasPublicMiddleware(body, router.name, middleware.middleware)

  const manualMiddleware =
    needsMiddleware &&
    (joinsPreviousLine ||
      mentionsPublicMiddleware(program, middleware.middleware))

  const firstPending = needsMiddleware && !manualMiddleware ? [middleware] : []

  const middlewareWarning = manualMiddleware
    ? `Add ${inlineRoute(router.name, middleware)} to ${file}.`
    : undefined

  if (firstPending.length === 0 && restPending.length === 0) {
    if (middlewareWarning !== undefined) return { warning: middlewareWarning }

    return {
      file: {
        path: file,
        content: source,
        edit: { verb: 'route', previous: source },
      },
    }
  }

  const result = new MagicString(source)
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const outer = indentAt(source, draw.start)

  const registeredResource = additions.find(
    (addition): addition is Extract<RouteAddition, { method: 'resources' }> =>
      addition.method === 'resources' && !restPending.includes(addition),
  )

  const lines = (indent: string, items: readonly RouteAddition[]): string[] =>
    items.map((addition) => indent + inlineRoute(router.name, addition))

  if (body.type === 'BlockStatement') {
    // Inserting after an early return would create an unreachable route.
    if (body.body.some((statement) => statement.type === 'ReturnStatement')) {
      return { warning: warnings(router.name) }
    }

    const indent =
      body.body
        .map((statement) => indentAt(source, statement.start))
        .find((spaces) => spaces.length > outer.length) ?? `${outer}  `

    const afterBrace = body.start + 1
    const leading = /^[\t ]*(?:\r?\n)?/.exec(source.slice(afterBrace))
    const firstOffset = afterBrace + (leading?.[0].length ?? 0)
    const close = body.end - 1

    if (firstOffset === close) {
      insertLines(
        source,
        result,
        body,
        close,
        lines(indent, [...firstPending, ...restPending]),
        indent,
        outer,
        newline,
        false,
      )
    } else {
      if (firstPending.length > 0) {
        insertLines(
          source,
          result,
          body,
          firstOffset,
          lines(indent, firstPending),
          indent,
          outer,
          newline,
          true,
        )
      }

      if (restPending.length > 0) {
        const resourceIndex =
          registeredResource === undefined
            ? -1
            : body.body.findIndex((statement) =>
                hasRoute(statement, router.name, registeredResource),
              )

        const existing = body.body[resourceIndex]
        const previousEnd = body.body[resourceIndex - 1]?.end ?? afterBrace

        const firstComment =
          existing &&
          comments.find(
            (comment) =>
              comment.start >= previousEnd &&
              comment.end <= existing.start &&
              (resourceIndex === 0 ||
                source.slice(previousEnd, comment.start).includes('\n')),
          )

        const restLines = lines(indent, restPending)

        if (existing !== undefined && joinsPrevious(source, existing)) {
          restLines.push(';')
        }

        insertLines(
          source,
          result,
          body,
          firstComment?.start ?? existing?.start ?? close,
          restLines,
          indent,
          outer,
          newline,
          existing !== undefined,
        )
      }
    }
  } else {
    const indent = `${outer}  `
    const previousIndent = indentAt(source, body.start)

    const expression = source
      .slice(body.start, body.end)
      .split(/\r?\n/)
      .map((line, index) => {
        if (index === 0) return indent + line

        return line.startsWith(previousIndent)
          ? indent + line.slice(previousIndent.length)
          : line
      })

    const head = draw.returnType?.end ?? draw.params.at(-1)?.end ?? draw.start
    const arrow = /^[\s,)]*=>/.exec(source.slice(head, body.start))
    const arrowEnd = arrow === null ? body.start : head + arrow[0].length

    const start = /^\s*$/.test(source.slice(arrowEnd, body.start))
      ? arrowEnd
      : body.start

    const tail = source.slice(body.end, routes.end)
    const end = /^\s*,?\s*\)$/.test(tail) ? routes.end - 1 : body.end

    const firstLines = lines(indent, firstPending)
    const restLines = lines(indent, restPending)

    if (
      registeredResource !== undefined &&
      joinsPreviousLine &&
      restLines.length > 0
    ) {
      restLines.push(';')
    }

    const statements =
      registeredResource === undefined
        ? [...firstLines, ...expression, ...restLines]
        : [...firstLines, ...restLines, ...expression]

    result.overwrite(
      start,
      end,
      [
        arrow !== null && start === arrowEnd ? ' {' : '{',
        ...statements,
        `${outer}}`,
      ].join(newline),
    )
  }

  return {
    ...(middlewareWarning !== undefined && { warning: middlewareWarning }),
    file: {
      path: file,
      content: result.toString(),
      edit: { verb: 'route', previous: source },
      detail: [...firstPending, ...restPending]
        .map((addition) => inlineRoute(router.name, addition))
        .join(', '),
    },
  }
}

function joinsPrevious(source: string, node: ESTree.Node): boolean {
  return /^[([`]/.test(source.slice(node.start, node.start + 1))
}

function insertLines(
  source: string,
  result: MagicString,
  body: ESTree.BlockStatement,
  offset: number,
  lines: readonly string[],
  indent: string,
  outer: string,
  newline: string,
  beforeStatement: boolean,
): void {
  const lineStart = source.lastIndexOf('\n', offset - 1) + 1
  const leading = source.slice(lineStart, offset)

  if (/^\s*$/.test(leading) && lineStart > body.start) {
    result.appendLeft(lineStart, [...lines, ''].join(newline))
  } else {
    result.appendLeft(
      offset,
      ['', ...lines, beforeStatement ? indent : outer].join(newline),
    )
  }
}

function inlineRoute(router: string, addition: RouteAddition): string {
  return `${router}.${addition.method}(${routeArgs(addition).join(', ')})`
}

export function indentAt(source: string, offset: number): string {
  const line = source.lastIndexOf('\n', offset - 1) + 1

  return /^[\t ]*/.exec(source.slice(line, offset))?.[0] ?? ''
}

function hasRoute(
  body: ESTree.Node,
  router: string,
  addition: Exclude<RouteAddition, { method: 'use' }>,
): boolean {
  let found = false

  walk(body, {
    enter(node) {
      if (
        found ||
        node.type === 'ArrowFunctionExpression' ||
        node.type === 'FunctionExpression' ||
        node.type === 'FunctionDeclaration'
      ) {
        this.skip()

        return
      }

      if (node.type === 'CallExpression')
        found = equivalent(node, router, addition)
    },
  })

  return found
}

function equivalent(
  node: ESTree.CallExpression,
  router: string,
  route: Exclude<RouteAddition, { method: 'use' }>,
): boolean {
  if (node.callee.type !== 'MemberExpression') return false

  const { object, property, computed } = node.callee

  if (object.type !== 'Identifier' || object.name !== router) return false

  const method =
    computed && property.type === 'Literal'
      ? property.value
      : !computed && property.type === 'Identifier'
        ? property.name
        : undefined

  if (method !== route.method) return false

  const [pathOrController, controller, action] = node.arguments

  if (route.method === 'resources') {
    return (
      pathOrController?.type === 'Identifier' &&
      pathOrController.name === route.controller
    )
  }

  return (
    pathOrController?.type === 'Literal' &&
    pathOrController.value === route.path &&
    controller?.type === 'Identifier' &&
    controller.name === route.controller &&
    action?.type === 'Literal' &&
    action.value === route.action
  )
}
