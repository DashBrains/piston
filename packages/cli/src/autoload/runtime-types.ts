import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type ESTree, parseSync } from 'vite'

const typesFile = new URL(
  import.meta.resolve('@cloudflare/workers-types/index.d.ts'),
)

/** Globals that `ServiceWorkerGlobalScope` in Cloudflare's types leaves out. */
const unlistedGlobals = [
  'BroadcastChannel',
  'Buffer',
  // Not a value, but Piston's generated files add to this namespace.
  'Cloudflare',
  'EventTarget',
  'ServiceWorkerGlobalScope',
]

interface RuntimeTypes {
  readonly code: string
  readonly program: ESTree.Program
  /** Every type that Cloudflare declares outside a module or namespace. */
  readonly declared: ReadonlySet<string>
  /** Every name that exists in a running Worker, such as `WebSocketPair`. */
  readonly globals: ReadonlySet<string>
}

let parsed: RuntimeTypes | undefined

/** Reports whether a class with this name would hide one of the runtime's. */
export function isRuntimeGlobal(name: string): boolean {
  return readRuntimeTypes().globals.has(name)
}

/**
 * Cloudflare declares about a thousand global types, such as `Comment` and
 * `Message`. Renders them with a prefix on the names that the application
 * uses for its own classes, because TypeScript would mix the two.
 */
export function renderRuntimeTypes(appNames: Iterable<string>): string {
  const { code, program, declared } = readRuntimeTypes()
  const renamed = new Set([...appNames].filter((name) => declared.has(name)))
  const output = new MagicString(code)
  // A module such as `cloudflare:workers` can declare the same name again.
  const inner: ReadonlySet<string>[] = []

  walk(program, {
    enter(node, parent) {
      if (node.type === 'TSModuleBlock') inner.push(declaredNames(node.body))
      if (node.type !== 'Identifier' || !renamed.has(node.name)) return
      if (isMemberName(node, parent)) return
      if (inner.some((names) => names.has(node.name))) return

      output.appendLeft(node.start, 'Cloudflare')
    },
    leave(node) {
      if (node.type === 'TSModuleBlock') inner.pop()
    },
  })

  return output.toString()
}

function readRuntimeTypes(): RuntimeTypes {
  if (parsed) return parsed

  const code = readFileSync(typesFile, 'utf8')
  const { program } = parseSync('index.d.ts', code)

  parsed = {
    code,
    program,
    declared: declaredNames(program.body),
    globals: findGlobals(program),
  }

  return parsed
}

/** `ServiceWorkerGlobalScope` lists what the runtime adds to JavaScript. */
function findGlobals(program: ESTree.Program): Set<string> {
  const scope = program.body.find(
    (node) =>
      node.type === 'TSInterfaceDeclaration' &&
      node.id.name === 'ServiceWorkerGlobalScope',
  )

  if (scope?.type !== 'TSInterfaceDeclaration') {
    throw new Error('@cloudflare/workers-types no longer lists the globals.')
  }

  const listed = scope.body.body.flatMap((member) =>
    member.type === 'TSPropertySignature' && member.key.type === 'Identifier'
      ? [member.key.name]
      : [],
  )

  // Node's own globals differ from the runtime's, so this asks for a clean set.
  const javascript = runInNewContext(
    'Object.getOwnPropertyNames(globalThis)',
  ) as string[]

  return new Set([...javascript, ...listed, ...unlistedGlobals])
}

function declaredNames(body: readonly ESTree.Node[]): Set<string> {
  return new Set(
    body.flatMap((node) => {
      const declaration =
        node.type === 'ExportNamedDeclaration' ? node.declaration : node

      return declaration &&
        'id' in declaration &&
        declaration.id?.type === 'Identifier'
        ? [declaration.id.name]
        : []
    }),
  )
}

/** Reports whether a name belongs to a member or a module's export. */
function isMemberName(node: ESTree.Node, parent: ESTree.Node | null): boolean {
  if (!parent) return false
  if (parent.type === 'TSQualifiedName') return parent.right === node
  if (parent.type === 'ExportSpecifier') return parent.exported === node
  if ('computed' in parent && parent.computed) return false

  return 'key' in parent && parent.key === node
}
