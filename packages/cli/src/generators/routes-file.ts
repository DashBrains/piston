import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type ESTree, parseSync } from 'vite'
import { readTarget } from '../file-writes.js'
import { literal } from './field-values.js'
import { callLine } from './template-layout.js'
import { type GeneratedFile } from './writer.js'

const file = 'config/routes.ts'

export type RouteAddition =
  | { readonly method: 'resources'; readonly controller: string }
  | {
      readonly method: 'get'
      readonly path: string
      readonly controller: string
      readonly action: string
    }

type RouteEdit =
  | { readonly file: GeneratedFile; readonly warning?: never }
  | { readonly file?: never; readonly warning: string }

/** Plans a route registration in a conventional Piston route callback. */
export function addRoute(
  source: string | undefined,
  addition: RouteAddition,
): RouteEdit {
  return addRoutes(source, [addition])
}

export async function planRoutes(
  root: string,
  additions: readonly RouteAddition[],
): Promise<RouteEdit | undefined> {
  if (additions.length === 0) return undefined

  return addRoutes(await readTarget(root, file), additions)
}

function routeArgs(addition: RouteAddition): readonly string[] {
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

  const { program, errors } = parseSync(file, source)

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

  const pending = additions.filter(
    (addition) => !hasRoute(body, router.name, addition),
  )

  if (pending.length === 0) {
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
    (addition) =>
      addition.method === 'resources' && !pending.includes(addition),
  )

  const lines = (indent: string): string[] =>
    pending.flatMap((addition) =>
      callLine(
        `${indent}${router.name}.${addition.method}`,
        routeArgs(addition),
      ),
    )

  if (body.type === 'BlockStatement') {
    // Inserting after an early return would create an unreachable route.
    if (body.body.some((statement) => statement.type === 'ReturnStatement')) {
      return { warning: warnings(router.name) }
    }

    const existing =
      registeredResource === undefined
        ? undefined
        : body.body.find((statement) =>
            hasRoute(statement, router.name, registeredResource),
          )

    const offset = existing?.start ?? body.end - 1
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1
    const leading = source.slice(lineStart, offset)

    const indent =
      body.body
        .map((statement) => indentAt(source, statement.start))
        .find((spaces) => spaces.length > outer.length) ?? `${outer}  `

    if (/^\s*$/.test(leading) && lineStart > body.start) {
      result.appendLeft(lineStart, [...lines(indent), ''].join(newline))
    } else {
      result.appendLeft(
        offset,
        ['', ...lines(indent), existing === undefined ? outer : indent].join(
          newline,
        ),
      )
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

    const statements =
      registeredResource === undefined
        ? [...expression, ...lines(indent)]
        : [...lines(indent), ...expression]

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
    file: {
      path: file,
      content: result.toString(),
      edit: { verb: 'route', previous: source },
      detail: pending
        .map((addition) => inlineRoute(router.name, addition))
        .join(', '),
    },
  }
}

function inlineRoute(router: string, addition: RouteAddition): string {
  return `${router}.${addition.method}(${routeArgs(addition).join(', ')})`
}

function indentAt(source: string, offset: number): string {
  const line = source.lastIndexOf('\n', offset - 1) + 1

  return /^[\t ]*/.exec(source.slice(line, offset))?.[0] ?? ''
}

function hasRoute(
  body: ESTree.Node,
  router: string,
  addition: RouteAddition,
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
  route: RouteAddition,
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
