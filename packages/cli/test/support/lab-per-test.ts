import { afterAll, afterEach, beforeAll, beforeEach, expect } from 'vitest'
import { openBlankDatabases } from '../../src/database/open-database.js'
import { MigrationLab } from './migration-lab.js'

/** Gives each test new migrations, in one database for the test file. */
export function labPerTest(): () => MigrationLab {
  let opened: Awaited<ReturnType<typeof openBlankDatabases>> | undefined
  let lab: MigrationLab | undefined

  const current = (): MigrationLab => {
    if (lab === undefined) throw new Error('No test is running.')

    return lab
  }

  beforeAll(async () => {
    opened = await openBlankDatabases()
  })

  beforeEach(() => {
    if (opened) lab = new MigrationLab(opened.databases[0])
  })

  afterEach(async () => {
    expect(await current().query('PRAGMA foreign_key_check')).toEqual([])
    await current().reset()
  })

  afterAll(async () => {
    await opened?.close()
  })

  return current
}
