import { readFileSync } from 'node:fs'
import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type ESTree, parseSync } from 'vite'

const typesFile = new URL(
  import.meta.resolve('@cloudflare/workers-types/index.d.ts'),
)

interface RuntimeTypes {
  readonly code: string
  readonly program: ESTree.Program
  /** Every name that exists in a running Worker, such as `WebSocketPair`. */
  readonly globals: ReadonlySet<string>
}

let parsed: RuntimeTypes | undefined

/** Reports whether a class with this name would hide one of the runtime's. */
export function isRuntimeGlobal(name: string): boolean {
  return name in globalThis || readRuntimeTypes().globals.has(name)
}

/**
 * Cloudflare declares about a thousand global types, such as `Comment` and
 * `Message`. Renders them with a prefix on the names that the application
 * uses for its own classes, because TypeScript would mix the two.
 */
export function renderRuntimeTypes(appNames: ReadonlySet<string>): string {
  const { code, program } = readRuntimeTypes()
  const output = new MagicString(code)

  walk(program, {
    enter(node) {
      if (node.type === 'Identifier' && appNames.has(node.name)) {
        output.appendLeft(node.start, 'Cloudflare')
      }
    },
  })

  return output.toString()
}

function readRuntimeTypes(): RuntimeTypes {
  if (parsed) return parsed

  const code = readFileSync(typesFile, 'utf8')
  const { program } = parseSync('index.d.ts', code)
  parsed = { code, program, globals: findGlobals(program) }

  return parsed
}

/** `ServiceWorkerGlobalScope` lists what the runtime puts on `globalThis`. */
function findGlobals(program: ESTree.Program): Set<string> {
  const scope = program.body.find(
    (node) =>
      node.type === 'TSInterfaceDeclaration' &&
      node.id.name === 'ServiceWorkerGlobalScope',
  )

  if (scope?.type !== 'TSInterfaceDeclaration') {
    throw new Error('@cloudflare/workers-types no longer lists the globals.')
  }

  return new Set(
    scope.body.body.flatMap((member) =>
      member.type === 'TSPropertySignature' && member.key.type === 'Identifier'
        ? [member.key.name]
        : [],
    ),
  )
}
