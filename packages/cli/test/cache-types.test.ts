import path from 'node:path'
import ts from 'typescript'
import { expect, test } from 'vitest'

test('the cache type error names the JSON requirement and the offending property', () => {
  const file = path.resolve(import.meta.dirname, 'cache-input.ts')

  const source = `
    import { cached } from '@pistonjs/storage/cache'

    const rates = { updatedAt: new Date() }
    void cached('rates', '1 minute', () => rates)
  `

  const options: ts.CompilerOptions = {
    target: ts.ScriptTarget.ES2024,
    module: ts.ModuleKind.NodeNext,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    types: [],
  }

  const host = ts.createCompilerHost(options)
  const readFile = host.getSourceFile.bind(host)

  host.getSourceFile = (name, languageVersion) =>
    name === file
      ? ts.createSourceFile(name, source, languageVersion)
      : readFile(name, languageVersion)

  const program = ts.createProgram([file], options, host)
  const [error, ...otherErrors] = ts.getPreEmitDiagnostics(program)

  expect(otherErrors).toEqual([])
  expect(error?.file?.fileName).toBe(file)

  const message = ts.flattenDiagnosticMessageText(
    error?.messageText ?? '',
    '\n',
  )

  expect(message).toContain('CachedStoresOnlyJsonValues')
  expect(message).toMatch(/The types of 'updatedAt(?:\.\w+)?' are incompatible/)
})
