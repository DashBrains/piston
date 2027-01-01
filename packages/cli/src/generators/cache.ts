import { findAppClasses } from '../autoload/app-classes.js'
import { type ModelOptions, writeModelPlan } from './model.js'
import { requireGeneratedNames } from './names.js'
import { FilePlan, type GeneratedFile } from './writer.js'

const model: GeneratedFile = {
  path: 'app/models/cached_value.ts',
  content: [
    '// Piston uses the table and column names directly in SQL.',
    'export class CachedValue extends ApplicationModel.fields({',
    '  key: string().required().unique(),',
    '  value: text().required(),',
    '  expiresAt: datetime().required(),',
    '}) {}',
    '',
  ].join('\n'),
}

const test: GeneratedFile = {
  path: 'test/models/cached_value_test.ts',
  content: [
    "import { expect, test } from 'vitest'",
    '',
    "test('cached reuses a value until it is removed', async () => {",
    "  expect(await cached('example', '1 minute', () => 'first')).toBe('first')",
    "  expect(await cached('example', '1 minute', () => 'second')).toBe('first')",
    '',
    "  await uncache('example')",
    "  expect(await cached('example', '1 minute', () => 'second')).toBe('second')",
    '})',
    '',
  ].join('\n'),
}

export async function generateCacheFiles(
  root: string,
  options: ModelOptions,
): Promise<void> {
  const files = [model, test]

  requireGeneratedNames(
    files.map(({ path }) => path),
    findAppClasses(root),
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)
  await writeModelPlan(plan, [model], options)
}
