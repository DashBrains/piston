import path from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'
import {
  isRuntimeGlobal,
  renderRuntimeTypes,
} from '../src/autoload/runtime-types.js'
import { typescriptNames } from '../src/autoload/typescript-names.js'

const options: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2024,
  lib: ['lib.es2024.d.ts'],
  types: [],
}

const runtimeFile = path.resolve('runtime.d.ts')
const applicationFile = path.resolve('application.ts')

function errors(runtimeTypes: string, application: string): string[] {
  const files = new Map([
    [runtimeFile, runtimeTypes],
    [applicationFile, application],
  ])

  const host = ts.createCompilerHost(options)
  const readFile = host.getSourceFile.bind(host)

  host.getSourceFile = (name, target) => {
    const code = files.get(path.resolve(name))

    return code === undefined
      ? readFile(name, target)
      : ts.createSourceFile(name, code, target)
  }

  const program = ts.createProgram([...files.keys()], options, host)

  return ts
    .getPreEmitDiagnostics(program)
    .map(({ messageText }) => ts.flattenDiagnosticMessageText(messageText, ' '))
}

function declaredTypes(code: string): string[] {
  return ts
    .createSourceFile('runtime.d.ts', code, ts.ScriptTarget.ES2024)
    .statements.flatMap((node) =>
      (ts.isInterfaceDeclaration(node) ||
        ts.isClassDeclaration(node) ||
        ts.isTypeAliasDeclaration(node)) &&
      node.name
        ? [node.name.text]
        : [],
    )
}

test("the types stay valid when an application takes any of Cloudflare's names", () => {
  const names = declaredTypes(renderRuntimeTypes([])).filter(
    (name) => !isRuntimeGlobal(name) && !typescriptNames.has(name),
  )

  const application = `
    import { EmailMessage } from 'cloudflare:email'
    import { DurableObject } from 'cloudflare:workers'

    export class Room extends DurableObject {
      isCursor(value: unknown): boolean {
        return value instanceof this.ctx.storage.sql.Cursor
      }
    }

    export const message = new EmailMessage('a@app.test', 'b@app.test', '')
    export type Kept = CloudflareComment
  `

  expect(names).toContain('SqlStorage')
  expect(names).toContain('DurableObject')
  expect(errors(renderRuntimeTypes(names), application)).toEqual([])
})

test("TypeScript's own names are all listed", () => {
  const program = ts.createProgram(
    [path.join(path.dirname(ts.getDefaultLibFilePath({})), 'lib.es2024.d.ts')],
    options,
  )

  const names = program
    .getSourceFiles()
    .flatMap(({ text }) => declaredTypes(text))
    .filter((name) => !isRuntimeGlobal(name))

  expect(new Set(names)).toEqual(typescriptNames)
})
