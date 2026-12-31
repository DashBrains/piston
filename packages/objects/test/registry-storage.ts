import { runInDurableObject } from 'cloudflare:test'
import { env, exports, withExports } from 'cloudflare:workers'

export async function resetRegistry(): Promise<void> {
  await env.DB.prepare(
    'CREATE TABLE IF NOT EXISTS registered_objects (id INTEGER PRIMARY KEY AUTOINCREMENT, object_class TEXT NOT NULL, uuid TEXT NOT NULL UNIQUE, lookup TEXT NOT NULL, lookup_key TEXT NOT NULL UNIQUE, state TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
  ).run()

  await env.DB.prepare('DELETE FROM registered_objects').run()
}

export async function expectEmpty(stub: DurableObjectStub): Promise<void> {
  await runInDurableObject(stub, (_wrapper, { storage }) => {
    const keys = [...storage.kv.list()]

    const tables = storage.sql
      .exec(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name != 'sqlite_sequence'",
      )
      .toArray()

    if (keys.length > 0 || tables.length > 0) {
      throw new Error(
        `Object storage is not empty. ${JSON.stringify({ keys, tables })}`,
      )
    }
  })
}

type Intercept = (id: string, call: () => Promise<unknown>) => Promise<unknown>

/** Interrupts one RPC at the caller while every other call goes to workerd. */
export async function interceptStore(
  method: string,
  intercept: Intercept,
  callback: () => Promise<unknown>,
): Promise<void> {
  const namespace = exports.RegistryStore

  await withExports(
    {
      ...exports,
      RegistryStore: {
        getByName(id: string) {
          const native = namespace.getByName(id)

          return new Proxy(
            {},
            {
              get(_target, name) {
                const fn: unknown = Reflect.get(native, name)

                if (typeof fn !== 'function') return fn

                return (...args: unknown[]) => {
                  const call = (): Promise<unknown> =>
                    Reflect.apply(fn, native, args)

                  return name === method ? intercept(id, call) : call()
                }
              },
            },
          )
        },
      },
    },
    callback,
  )
}
