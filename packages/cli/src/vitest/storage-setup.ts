import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { generatedNotice, writeIfChanged } from '../autoload/generated-files.js'
import { databaseBinding } from '../database/binding.js'
import { readMigrations } from '../migrations/read.js'

export const storageSetup = '.piston/test-storage.js'

export async function writeStorageSetup(
  root: string,
  database: boolean,
): Promise<void> {
  const file = path.join(root, storageSetup)
  const content = await renderStorageSetup(root, database)

  mkdirSync(path.dirname(file), { recursive: true })
  writeIfChanged(file, content)
}

async function renderStorageSetup(
  root: string,
  database: boolean,
): Promise<string> {
  try {
    const migrations = database ? await readMigrations(root) : []

    return [
      generatedNotice,
      database
        ? `import { applyD1Migrations, env, reset } from 'cloudflare:test'`
        : `import { reset } from 'cloudflare:test'`,
      `import { aroundEach } from 'vitest'`,
      // The plugin has no public function for this. Its version is pinned.
      `import { waitForGlobalWaitUntil } from 'cloudflare:test-internal'`,
      '',
      'aroundEach(async (runTest) => {',
      '  await reset()',
      ...(database
        ? [
            `  await applyD1Migrations(env.${databaseBinding}, ${JSON.stringify(migrations)})`,
          ]
        : []),
      '  await runTest()',
      // Work left by a request would write into the next test's storage.
      '  await waitForGlobalWaitUntil()',
      '})',
      '',
    ].join('\n')
  } catch (error) {
    // Report a failed read in the next run, without keeping the old SQL.
    return `${generatedNotice}\nthrow new Error(${JSON.stringify(String(error))})\n`
  }
}
