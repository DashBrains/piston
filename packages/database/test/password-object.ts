import { DurableObject } from 'cloudflare:workers'
import { Model, password, string } from '../src/index.js'
import { objectTables } from '../src/objects/index.js'

class Account extends Model.fields({
  email: string(),
  password: password().required(),
}) {}

export class PasswordObject extends DurableObject {
  static readonly models = [Account]

  static readonly #tables = objectTables(this, [
    {
      name: 'create_accounts',
      queries: [
        'create table accounts (id integer primary key autoincrement, email text, password text not null, created_at integer not null, updated_at integer not null)',
      ],
    },
  ])

  create(
    email: string,
    password: string,
  ): Promise<{ id: number; token: string; unguardedToken: string }> {
    return this.#inObject(() =>
      this.ctx.storage.transaction(async () => {
        const account = await Account.create({ email, password })

        const token = await account.signedToken('reset', {
          expiresIn: '15 minutes',
          untilChanged: ['password'],
        })

        const unguardedToken = await account.signedToken('reset', {
          expiresIn: '15 minutes',
        })

        return { id: account.id, token, unguardedToken }
      }),
    )
  }

  authenticate(email: string, password: string): Promise<number | null> {
    return this.#inObject(
      async () =>
        (await Account.authenticateBy({ email, password }))?.id ?? null,
    )
  }

  findToken(token: string): Promise<number | null> {
    return this.#inObject(
      async () => (await Account.findBySignedToken('reset', token))?.id ?? null,
    )
  }

  change(id: number, password: string, rollback: boolean): Promise<void> {
    return this.#inObject(() =>
      this.ctx.storage.transaction(async (transaction) => {
        const account = await Account.find(id)
        await account.update({ password })

        if (rollback) transaction.rollback()
      }),
    )
  }

  #inObject<T>(callback: () => T): T {
    const { storage, id } = this.ctx
    PasswordObject.#tables.open(storage)

    return PasswordObject.#tables.run(storage, id, callback)
  }
}
