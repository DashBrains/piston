import { walk } from 'oxc-walker'
import { type ESTree } from 'vite'

/** Finds a `r.use(publicFiles())` that covers every route of the callback. */
export function hasPublicMiddleware(
  body: ESTree.Node,
  router: string,
  name: string,
): boolean {
  return (
    body.type === 'BlockStatement' &&
    body.body.some((statement) => {
      if (statement.type !== 'ExpressionStatement') return false

      const { expression } = statement

      if (expression.type !== 'CallExpression' || expression.optional)
        return false

      const { callee, arguments: args } = expression
      const [handler] = args

      return (
        callee.type === 'MemberExpression' &&
        !callee.computed &&
        !callee.optional &&
        callee.object.type === 'Identifier' &&
        callee.object.name === router &&
        callee.property.type === 'Identifier' &&
        callee.property.name === 'use' &&
        args.length === 1 &&
        handler?.type === 'CallExpression' &&
        !handler.optional &&
        handler.callee.type === 'Identifier' &&
        handler.callee.name === name
      )
    })
  )
}

/** Finds a use of the middleware that the generator cannot judge. */
export function mentionsPublicMiddleware(
  program: ESTree.Program,
  name: string,
): boolean {
  let found = false

  walk(program, {
    enter(node) {
      if (found) {
        this.skip()

        return
      }

      if (node.type === 'ImportSpecifier') {
        const imported =
          node.imported.type === 'Identifier'
            ? node.imported.name
            : node.imported.value

        found = imported === name && node.local.name !== name
      }

      if (node.type === 'CallExpression') {
        let callee = node.callee
        while (callee.type === 'ParenthesizedExpression')
          callee = callee.expression

        const target =
          callee.type === 'MemberExpression' ? callee.property : callee

        found =
          (target.type === 'Identifier' && target.name === name) ||
          (target.type === 'Literal' && target.value === name)
      }
    },
  })

  return found
}
