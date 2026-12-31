import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type ESTree, parseSync } from 'vite'
import { literal } from './field-values.js'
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
  const args =
    addition.method === 'resources'
      ? [addition.controller]
      : [literal(addition.path), addition.controller, literal(addition.action)]

  const call = `${addition.method}(${args.join(', ')})`
  const warning = `Add r.${call} to ${file}.`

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

  if (router?.type !== 'Identifier') return { warning }

  const { body } = draw

  if (body === null) return { warning }

  const line = `${router.name}.${call}`

  if (hasRoute(body, router.name, addition)) {
    return { file: { path: file, content: source } }
  }

  const result = new MagicString(source)
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const outer = indentAt(source, draw.start)

  if (body.type === 'BlockStatement') {
    // Inserting after an early return would create an unreachable route.
    if (body.body.some((statement) => statement.type === 'ReturnStatement')) {
      return { warning: `Add ${line} to ${file}.` }
    }

    const close = body.end - 1
    const closeStart = source.lastIndexOf('\n', close - 1) + 1
    const closing = source.slice(closeStart, close)

    const indent =
      body.body
        .map((statement) => indentAt(source, statement.start))
        .find((spaces) => spaces.length > outer.length) ?? `${outer}  `

    if (/^\s*$/.test(closing) && closeStart > body.start) {
      result.appendLeft(closeStart, `${indent}${line}${newline}`)
    } else {
      result.appendLeft(close, `${newline}${indent}${line}${newline}${outer}`)
    }
  } else {
    const expression = source.slice(body.start, body.end)
    const indent = `${outer}  `

    result.overwrite(
      body.start,
      body.end,
      ['{', `${indent}${expression}`, `${indent}${line}`, `${outer}}`].join(
        newline,
      ),
    )
  }

  return {
    file: {
      path: file,
      content: result.toString(),
      edit: { verb: 'route', previous: source },
      detail: line,
    },
  }
}

function indentAt(source: string, offset: number): string {
  const line = source.lastIndexOf('\n', offset - 1) + 1

  return /^[\t ]*/.exec(source.slice(line, offset))?.[0] ?? ''
}

function hasRoute(
  body: ESTree.BlockStatement | ESTree.Expression,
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
