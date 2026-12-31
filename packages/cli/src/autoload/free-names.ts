import { ScopeTracker, isReferenceIdentifier, walk } from 'oxc-walker'
import { type ESTree } from 'vite'

type Node = ESTree.Node

export interface FreeNames {
  /** Names that the file needs while it loads, such as a base class. */
  readonly whileLoading: ReadonlySet<string>
  /** Names that only appear inside functions, which run later. */
  readonly insideFunctions: ReadonlySet<string>
}

/** Finds the names that a file uses but does not declare or import. */
export function findFreeNames(program: ESTree.Program): FreeNames {
  const scopes = new ScopeTracker({ preserveExitedScopes: true })
  const whileLoading = new Set<string>()
  const insideFunctions = new Set<string>()
  let depth = 0

  // The first pass collects every declaration, so the second one knows about
  // those that come after their use.
  walk(program, { scopeTracker: scopes })
  scopes.freeze()

  walk(program, {
    scopeTracker: scopes,
    enter(node, parent) {
      if (runsLater(node, parent)) depth += 1
      if (node.type !== 'Identifier') return
      if (!isReferenceIdentifier(node, parent)) return
      if (scopes.isDeclared(node.name)) return

      const names = depth > 0 ? insideFunctions : whileLoading
      names.add(node.name)
    },
    leave(node, parent) {
      if (runsLater(node, parent)) depth -= 1
    },
  })

  return { whileLoading, insideFunctions }
}

/** Function bodies and the values of instance fields run after the file loads. */
function runsLater(node: Node, parent: Node | null): boolean {
  if (
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression'
  ) {
    return true
  }

  return (
    parent?.type === 'PropertyDefinition' &&
    !parent.static &&
    parent.value === node
  )
}
