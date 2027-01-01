import { randomInt } from 'node:crypto'
import path from 'node:path'
import MagicString from 'magic-string'
import { type ESTree, parseSync } from 'vite'
import { readTarget } from '../../file-writes.js'
import { cloudflareConfigFile as file } from '../../worker-settings.js'
import { literal } from '../field-values.js'
import { indentAt } from '../routes-file.js'
import { type GeneratedFile } from '../writer.js'

const configPackage = '@pistonjs/cli/config'
const bindingNames = ['SECRET_KEY', 'SIGN_IN_LIMIT'] as const
type Binding = (typeof bindingNames)[number]
type Value = Extract<
  ESTree.ObjectExpression['properties'][number],
  { type: 'Property' }
>['value']

export async function planAuthConfig(
  root: string,
): Promise<GeneratedFile | { readonly warning: string }> {
  const previous = await readTarget(root, file)

  if (previous === undefined) {
    const manifest = await readTarget(root, 'package.json')
    const { name } = JSON.parse(manifest ?? '{}') as { name?: string }

    const workerName =
      (name || path.basename(root))
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .slice(0, 63)
        .replace(/^-|-$/g, '') || 'my-worker'

    return {
      path: file,
      content: `import { bindings, defineWorker } from '${configPackage}'

export default {
  worker: defineWorker({
    name: ${literal(workerName)},
    env: {
${bindingLines(bindingNames, 'bindings')
  .map((line) => '      ' + line)
  .join('\n')}
    },
  }),
}
`,
    }
  }

  return editConfig(previous)
}

function editConfig(previous: string): GeneratedFile | { warning: string } {
  const { program, errors } = parseSync(file, previous)

  if (errors.length > 0) return manual(bindingNames)

  const names = configImports(program)

  const exported = program.body.find(
    (node) => node.type === 'ExportDefaultDeclaration',
  )

  if (exported === undefined) return manual(bindingNames)

  const config = argumentOf(exported.declaration, names.get('defineConfig'))

  const settings = propertiesOf(
    config?.type === 'ArrowFunctionExpression' ? config.body : config,
  )

  const worker = argumentOf(settings?.get('worker'), names.get('defineWorker'))
  const fields = propertiesOf(worker)

  if (worker?.type !== 'ObjectExpression' || !fields)
    return manual(bindingNames)

  const env = fields.get('env')
  const bindings = propertiesOf(env)

  if (env !== undefined && (env.type !== 'ObjectExpression' || !bindings))
    return manual(bindingNames)

  const missing = bindingNames.filter((name) => !bindings?.has(name))
  const edit = { verb: 'update', previous } as const

  if (missing.length === 0) return { path: file, content: previous, edit }

  const imported = names.get('bindings')

  // Another value has the name that the import would take.
  if (imported === undefined && /\bbindings\b/.test(previous))
    return manual(missing)

  const object = env ?? worker
  const outer = indentAt(previous, object.start)
  const indent = outer + '  '
  const newline = previous.includes('\r\n') ? '\r\n' : '\n'
  const lines = bindingLines(missing, imported ?? 'bindings')

  const additions =
    env === undefined
      ? ['env: {', ...lines.map((line) => '  ' + line), '},']
      : lines

  const text = additions.map((line) => indent + line).join(newline)
  const next = previous.slice(object.start + 1)

  const tail = /^[\t ]*\r?\n/.test(next)
    ? ''
    : newline + (/^[\t ]*}/.test(next) ? outer : indent)

  const result = new MagicString(previous)
  result.appendLeft(object.start + 1, newline + text + tail)

  if (imported === undefined) {
    const last = program.body.findLast(isConfigImport)?.specifiers.at(-1)

    if (last?.type === 'ImportSpecifier')
      result.appendLeft(last.end, ', bindings')
    else result.prepend(`import { bindings } from '${configPackage}'${newline}`)
  }

  return { path: file, content: result.toString(), edit }
}

function isConfigImport(node: ESTree.Node): node is ESTree.ImportDeclaration {
  return (
    node.type === 'ImportDeclaration' &&
    node.importKind !== 'type' &&
    node.source.value === configPackage
  )
}

function configImports(program: ESTree.Program): ReadonlyMap<string, string> {
  const names = new Map<string, string>()

  for (const node of program.body) {
    if (!isConfigImport(node)) continue

    for (const item of node.specifiers) {
      if (item.type !== 'ImportSpecifier' || item.importKind === 'type')
        continue

      const key =
        item.imported.type === 'Identifier'
          ? item.imported.name
          : item.imported.value

      names.set(key, item.local.name)
    }
  }

  return names
}

function argumentOf(
  node: ESTree.Node | undefined,
  helper: string | undefined,
): ESTree.Node | undefined {
  if (
    node?.type === 'CallExpression' &&
    node.callee.type === 'Identifier' &&
    node.callee.name === helper
  )
    return node.arguments[0]

  return node
}

function propertiesOf(
  node: ESTree.Node | undefined,
): ReadonlyMap<string, Value> | undefined {
  if (node?.type === 'ParenthesizedExpression')
    return propertiesOf(node.expression)
  if (node?.type !== 'ObjectExpression') return undefined

  const properties = new Map<string, Value>()

  for (const property of node.properties) {
    if (property.type !== 'Property' || property.computed) return undefined

    const { key, value } = property

    const name =
      key.type === 'Identifier'
        ? key.name
        : key.type === 'Literal'
          ? key.value
          : undefined

    if (typeof name !== 'string' || properties.has(name)) return undefined

    properties.set(name, value)
  }

  return properties
}

function bindingLines(missing: readonly Binding[], binding: string): string[] {
  return missing.map((name) =>
    name === 'SECRET_KEY'
      ? `SECRET_KEY: ${binding}.secret(),`
      : `SIGN_IN_LIMIT: ${binding}.rateLimit({ namespace: '${randomInt(1, 2 ** 32)}', simple: { limit: 10, period: 60 } }),`,
  )
}

function manual(missing: readonly Binding[]): { warning: string } {
  return {
    warning: [
      `Add the missing auth bindings to the worker's env in ${file}.`,
      `Import bindings from '${configPackage}' if needed.`,
      ...bindingLines(missing, 'bindings').map((line) => '  ' + line),
    ].join('\n'),
  }
}
