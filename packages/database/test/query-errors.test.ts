import { beforeEach, expect, test } from 'vitest'
import { Model, RecordInvalid, belongsTo, string } from '../src/index.js'
import { d1 } from './d1.js'
import { createTables } from './support/tables.js'

const token = 'secret-token'

class Team extends Model.fields({ name: string().unique() }) {}

class Session extends Model.fields({
  token: string(),
  team: belongsTo(() => Team),
}) {}

beforeEach(() => createTables({ Session, Team }))

/** Everything that a log could show of an error. */
async function shownBy(query: PromiseLike<unknown>): Promise<string> {
  const error = await Promise.resolve(query).then(
    () => {
      throw new Error('The query did not fail.')
    },
    (reason: unknown) => reason,
  )

  const shown: string[] = []

  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    shown.push(cause.message, cause.stack ?? '', JSON.stringify(cause))
  }

  return shown.join('\n')
}

test('a write that Piston cannot explain hides the values', async () => {
  await d1.exec(
    'create unique index one_token on sessions (lower(token), team_id is null)',
  )

  const session = await Session.create({ token })
  const other = await Session.create({ token: 'other' })
  expect(session.id).toBe(1)

  for (const write of [
    () => Session.create({ token }),
    () => other.update({ token: token.toUpperCase() }),
  ]) {
    const shown = await shownBy(write())
    expect(shown).toContain("UNIQUE constraint failed: index 'one_token'")
    expect(shown.toLowerCase()).not.toContain(token)
  }
})

test('a read, a count and a delete that fail hide the values', async () => {
  const session = await Session.create({ token })
  await d1.exec('drop table sessions')

  for (const query of [
    () => Session.where({ token }),
    () => Session.where({ token }).count(),
    () => Session.where({ token }).find(1),
    () => session.reload(),
    () => session.destroy(),
  ]) {
    const shown = await shownBy(query())
    expect(shown).toContain('no such table: sessions')
    expect(shown).not.toContain(token)
    expect(shown).not.toContain('params')
  }
})

test('an error that Piston explains hides the values too', async () => {
  await Team.create({ name: token })

  const error = await Team.create({ name: token }).catch(
    (reason: unknown) => reason,
  )

  expect(error).toBeInstanceOf(RecordInvalid)
  expect(await shownBy(Promise.reject(error as Error))).not.toContain(token)
})
