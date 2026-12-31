import { cpSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from './support/models-fixture.js'

test('an application with installed packages finds its models', async () => {
  const root = copyModelsFixture()

  try {
    // The workspace links them, which hides a second copy of the package.
    for (const name of ['core', 'database']) {
      const target = path.join(root, 'node_modules/@pistonjs', name)
      mkdirSync(target, { recursive: true })

      for (const entry of ['package.json', 'dist']) {
        cpSync(
          path.join(import.meta.dirname, '../..', name, entry),
          path.join(target, entry),
          { recursive: true },
        )
      }
    }

    const generate = () => runPiston(root, ['generate', 'migration'])
    expect((await generate()).stdout).toMatch(/_create_posts\.sql$/)

    expect(await generate()).toEqual({
      status: 0,
      stdout: 'No schema changes.',
      stderr: '',
    })
  } finally {
    rmSync(root, { recursive: true })
  }
})
