import { type Controller } from '@pistonjs/core'
import { expectTypeOf } from 'vitest'
import { Model, type Password, password, string } from '../src/index.js'

class Member extends Model.fields({
  email: string().required(),
  password: password().required(),
  recovery: password(),
}) {}

class Article extends Model.fields({ title: string().required() }) {}

export async function checkPasswordTypes(
  controller: Controller,
): Promise<void> {
  const member = new Member({
    email: 'member@example.test',
    password: 'a password',
  })

  expectTypeOf(member.password).toEqualTypeOf<Password>()
  expectTypeOf(member.recovery).toEqualTypeOf<Password | null>()

  expectTypeOf(member.password.matches('a password')).toEqualTypeOf<
    Promise<boolean>
  >()

  expectTypeOf(member.update({ password: 'new password' })).toEqualTypeOf<
    Promise<void>
  >()

  expectTypeOf(member.toJSON()).not.toHaveProperty('password')
  expectTypeOf(member.toJSON()).not.toHaveProperty('recovery')

  const input = await controller.params.permit(Member, 'password')
  expectTypeOf(input.password).toEqualTypeOf<string>()

  expectTypeOf(
    Member.authenticateBy({ email: member.email, password: input.password }),
  ).toEqualTypeOf<Promise<Member | null>>()

  expectTypeOf(
    Member.authenticateBy({ id: 1, recovery: input.password }),
  ).toEqualTypeOf<Promise<Member | null>>()

  expectTypeOf(Member.findBySignedToken('reset', 'token')).toEqualTypeOf<
    Promise<Member | null>
  >()

  expectTypeOf(Article.findBySignedToken('edit', 'token')).toEqualTypeOf<
    Promise<Article | null>
  >()

  expectTypeOf(
    member.signedToken('reset', {
      expiresIn: '15 minutes',
      untilChanged: ['password', 'email'],
    }),
  ).toEqualTypeOf<Promise<string>>()

  // @ts-expect-error Models without a password field have no authenticateBy().
  void Article.authenticateBy
  // @ts-expect-error Password fields are not searchable as text.
  void Member.where({ password: 'a password' })
  // @ts-expect-error Authentication needs a password.
  void Member.authenticateBy({ email: member.email })
  // @ts-expect-error Authentication needs a field to find the record.
  void Member.authenticateBy({ password: 'a password' })

  // @ts-expect-error Authentication takes one password field at a time.
  void Member.authenticateBy({
    email: member.email,
    password: 'a password',
    recovery: 'another password',
  })

  // @ts-expect-error Authentication takes the password as text.
  void Member.authenticateBy({ email: member.email, password: member.password })
  // @ts-expect-error Token expiry is required.
  void member.signedToken('reset', {})

  void member.signedToken('reset', {
    expiresIn: '1 day',
    // @ts-expect-error A token can depend only on model fields.
    untilChanged: ['absent'],
  })
}
