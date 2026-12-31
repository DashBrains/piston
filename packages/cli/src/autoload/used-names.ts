import { ScopeTracker, isReferenceIdentifier, walk } from 'oxc-walker'
import { type ESTree } from 'vite'

type Node = ESTree.Node

export interface UsedNames {
  /** Names that the file needs while it loads, such as a base class. */
  readonly whileLoading: ReadonlySet<string>
  /** Names that only appear inside functions, which run later. */
  readonly insideFunctions: ReadonlySet<string>
}

/**
 * Finds which of the given names a file uses without declaring or importing
 * them. A parameter or local variable with such a name counts as a use inside a
 * function. That is harmless, because it still hides the import.
 */
export function findUsedNames(
  program: ESTree.Program,
  names: readonly string[],
): UsedNames {
  const available = new Set(names)
  const whileLoading = new Set<string>()
  const insideFunctions = new Set<string>()
  const scopes = new ScopeTracker({ preserveExitedScopes: true })
  let depth = 0

  walk(program, { scopeTracker: scopes })
  scopes.freeze()

  walk(program, {
    scopeTracker: scopes,
    enter(node, parent) {
      if (node.type === 'Program') {
        for (const name of names) {
          if (scopes.isDeclared(name)) available.delete(name)
        }
      }

      // `export { User } from './file'` names what the other file holds.
      if (node.type === 'ExportNamedDeclaration' && node.source) this.skip()
      if (runsLater(node, parent)) depth += 1
      if (node.type !== 'Identifier' && node.type !== 'JSXIdentifier') return
      if (!available.has(node.name)) return
      if (!isReferenceIdentifier(node, parent)) return

      if (depth > 0) insideFunctions.add(node.name)
      else if (!scopes.isDeclared(node.name)) whileLoading.add(node.name)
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
