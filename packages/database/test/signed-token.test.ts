import { env } from 'cloudflare:workers'
import { readSigned, signValue } from '@pistonjs/core/signing'
import { beforeEach, expect, test, vi } from 'vitest'
import { Model, datetime, password, string } from '../src/index.js'
import { d1 } from './d1.js'
import { createTables, recordSql } from './support/tables.js'

class Member extends Model.fields({
  email: string().required(),
  label: string(),
  birthday: datetime(),
  password: password(),
}) {}

class OtherMember extends Model.fields({ email: string() }) {}

class MemberAlias extends Model.fields({ email: string() }) {
  static override readonly tableName = 'members'
}

const purpose = 'password reset'
const email = 'member@example.test'

beforeEach(async () => {
  vi.restoreAllMocks()
  await createTables({ Member, OtherMember })
})

test('rejects missing, malformed, expired, changed and wrong-scope tokens', async () => {
  const member = await Member.create({ email })
  const other = await OtherMember.create({ email })
  expect(other.id).toBe(member.id)
  const token = await member.signedToken(purpose, { expiresIn: '15 minutes' })

  await expect(Member.findBySignedToken(purpose, token)).resolves.toMatchObject(
    { id: member.id },
  )

  const expired = await member.signedToken(purpose, { expiresIn: '0 seconds' })
  const changed = `${token[0] === 'A' ? 'B' : 'A'}${token.slice(1)}`

  const signedCookie = await signValue(env, {
    purpose: 'cookie',
    value: 'a cookie',
  })

  const statements = recordSql()

  for (const input of [
    undefined,
    {},
    'garbage',
    changed,
    expired,
    signedCookie,
  ]) {
    await expect(Member.findBySignedToken(purpose, input)).resolves.toBeNull()
  }

  await expect(Member.findBySignedToken('different', token)).resolves.toBeNull()

  await expect(
    OtherMember.findBySignedToken(purpose, token),
  ).resolves.toBeNull()

  await expect(
    MemberAlias.findBySignedToken(purpose, token),
  ).resolves.toBeNull()

  expect(statements).toEqual([])

  await member.destroy()
  await expect(Member.findBySignedToken(purpose, token)).resolves.toBeNull()

  await expect(
    member.signedToken(purpose, { expiresIn: '15 minutes' }),
  ).rejects.toThrow('Member')
})

test('binds a token to saved database values and ignores in-memory edits', async () => {
  const birthday = new Date('2000-01-01')

  const member = await Member.create({
    email,
    birthday,
    password: 'plain password',
  })

  const options = {
    expiresIn: '15 minutes',
    untilChanged: ['birthday', 'password'],
  } as const

  member.birthday = new Date('2020-01-01')

  const token = await member.signedToken(purpose, options)
  const payload = await readSigned(env, { purpose: 'token', signed: token })

  const row = await d1
    .prepare('select birthday, password from members where id = ?')
    .bind(member.id)
    .first()

  const raw = JSON.stringify([row?.birthday, row?.password])

  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(raw),
  )

  expect(payload).toContain(
    btoa(String.fromCharCode(...new Uint8Array(digest))),
  )

  expect(payload).not.toContain(String(row?.password))

  const fresh = await Member.find(member.id)
  await fresh.update({ label: 'a different field' })

  await expect(Member.findBySignedToken(purpose, token)).resolves.toMatchObject(
    {
      birthday,
      label: 'a different field',
    },
  )

  await fresh.update({ password: 'changed password' })
  await expect(Member.findBySignedToken(purpose, token)).resolves.toBeNull()

  const freshToken = await member.signedToken(purpose, options)

  await expect(
    Member.findBySignedToken(purpose, freshToken),
  ).resolves.toMatchObject({ birthday })
})

test('explains unsaved records, unknown fields and invalid durations', async () => {
  const member = new Member({ email })

  await expect(
    member.signedToken(purpose, { expiresIn: '1 minute' }),
  ).rejects.toThrow('Save the record before calling signedToken()')

  await member.save()

  await expect(
    member.signedToken(purpose, { expiresIn: '1 week' as never }),
  ).rejects.toThrow(
    'expiresIn must be a whole number of seconds, minutes, hours or days.',
  )

  await expect(
    member.signedToken(purpose, {
      expiresIn: '1 minute',
      untilChanged: ['unknown' as never],
    }),
  ).rejects.toThrow('Use a model field in untilChanged.')
})
