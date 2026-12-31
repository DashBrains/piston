import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { generateModelFiles } from '../../src/generators/model.js'
import { planRoutes } from '../../src/generators/routes-file.js'
import { FilePlan } from '../../src/generators/writer.js'
import { planMigration, writeChanges } from '../../src/migrations/generate.js'
import { copyModelsFixture } from '../support/models-fixture.js'

const failure = vi.hoisted(() => ({ target: '' }))

vi.mock(import('../../src/migrations/generate.js'), { spy: true })

vi.mock(import('node:fs/promises'), async (original) => {
  const fs = await original()

  return {
    ...fs,
    rename: async (...args: Parameters<typeof fs.rename>) => {
      if (args[1] === failure.target)
        throw new Error('The schema could not be saved.')

      return fs.rename(...args)
    },
  }
})

let root: string | undefined

afterEach(() => {
  failure.target = ''
  vi.restoreAllMocks()

  if (root !== undefined) rmSync(root, { recursive: true })
})

test('a failed schema write rolls back created and replaced files without reporting success', async () => {
  root = mkdtempSync(path.join(import.meta.dirname, '../fixtures/copy-writer-'))
  writeFileSync(path.join(root, 'model.ts'), 'original\n')
  failure.target = path.join(root, 'schema.json')
  const output = vi.spyOn(process.stdout, 'write').mockReturnValue(true)

  const plan = new FilePlan(root, { force: true })

  await plan.collect([
    { path: 'model.ts', content: 'replacement\n' },
    { path: 'migration.sql', content: 'SQL\n' },
    { path: 'schema.json', content: '{}\n' },
  ])

  await expect(plan.write()).rejects.toThrow('The schema could not be saved.')
  expect(readdirSync(root)).toEqual(['model.ts'])
  expect(readFileSync(path.join(root, 'model.ts'), 'utf8')).toBe('original\n')
  expect(output).not.toHaveBeenCalled()
})

test('standalone migration generation also rolls back a failed schema write', async () => {
  root = copyModelsFixture()
  failure.target = path.join(root, 'db/schema.json')

  await expect(
    writeChanges(root, { name: undefined, empty: false }),
  ).rejects.toThrow('The schema could not be saved.')

  expect(readdirSync(path.join(root, 'db/migrate'))).toEqual([])
})

test.each(['force', 'skip'] as const)(
  'a migration created during planning stops the whole plan with --%s',
  async (flag) => {
    const fixture = mkdtempSync(
      path.join(import.meta.dirname, '../fixtures/copy-writer-'),
    )

    root = fixture
    const migration = 'db/migrate/20261231000000_create_articles.sql'

    vi.mocked(planMigration).mockImplementationOnce(async () => {
      const target = path.join(fixture, migration)
      mkdirSync(path.dirname(target), { recursive: true })
      writeFileSync(target, '-- Another migration\n')

      return {
        migration: {
          path: migration,
          content: '-- Planned migration\n',
          previous: undefined,
        },
        schema: {
          path: 'db/schema.json',
          content: '{}\n',
          previous: undefined,
        },
        deleted: [],
      }
    })

    await expect(
      generateModelFiles(fixture, 'Article', [], { [flag]: true }),
    ).rejects.toThrow('changed during generation')

    expect(readFileSync(path.join(fixture, migration), 'utf8')).toBe(
      '-- Another migration\n',
    )

    expect(existsSync(path.join(fixture, 'db/schema.json'))).toBe(false)
    expect(existsSync(path.join(fixture, 'app/models/article.ts'))).toBe(false)
  },
)

test('an already registered route still guards its original contents', async () => {
  root = mkdtempSync(path.join(import.meta.dirname, '../fixtures/copy-writer-'))
  const source = 'export default routes((r) => r.resources(PostsController))\n'

  const file = path.join(root, 'config/routes.ts')
  mkdirSync(path.dirname(file))
  writeFileSync(file, source)

  const edit = await planRoutes(root, [
    {
      method: 'resources',
      controller: 'PostsController',
    },
  ])

  if (edit?.file === undefined) throw new Error(edit?.warning)

  writeFileSync(file, `// Added meanwhile\n${source}`)

  const plan = new FilePlan(root, { force: true })

  await expect(plan.collect([edit.file])).rejects.toThrow(
    'changed during generation',
  )
})
