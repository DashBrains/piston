import { expectTypeOf } from 'vitest'
import { Counter } from './counter.js'
import { RegistryOutlet, RegistryStore } from './registry-store.js'
import { DurableObject } from '@pistonjs/objects'

class Widened extends DurableObject {
  static lookup = ['domain']
}

async function calls(): Promise<void> {
  const store = await RegistryStore.create({
    market: 'CA',
    domain: 'shop.example',
  })

  const renamed = await store.rename({ market: 'CA', domain: 'new.example' })
  const found = await RegistryStore.find(store.id)

  const lookedUp = await RegistryStore.findBy({
    domain: 'new.example',
    market: 'CA',
  })

  const addressed = RegistryStore.get(store.id)
  const outlet = await RegistryOutlet.create()

  expectTypeOf(renamed).toEqualTypeOf<typeof store>()
  expectTypeOf(found).toEqualTypeOf<typeof store>()
  expectTypeOf(lookedUp).toEqualTypeOf<typeof store>()

  expectTypeOf(store.lookup).toEqualTypeOf<
    Readonly<{ domain: string; market: string }>
  >()

  expectTypeOf(addressed.id).toEqualTypeOf<string>()
  expectTypeOf(addressed).not.toHaveProperty('lookup')
  expectTypeOf(addressed).not.toHaveProperty('destroy')
  expectTypeOf(outlet.lookup).toEqualTypeOf<Readonly<Record<never, string>>>()
  expectTypeOf(RegistryStore.all()).toEqualTypeOf<AsyncIterable<typeof store>>()

  // @ts-expect-error A registered class requires an ID.
  RegistryStore.get()
  // @ts-expect-error A registered class cannot be addressed by name.
  RegistryStore.named('shop.example')
  // @ts-expect-error An unregistered class cannot be addressed by ID.
  Counter.get('id')
  // @ts-expect-error An unregistered class cannot create registry records.
  await Counter.create()
  // @ts-expect-error An unregistered class has no ready records.
  Counter.all()
  // @ts-expect-error ID-only objects take no lookup values.
  await RegistryOutlet.create({})
  // @ts-expect-error ID-only objects cannot be found by a key.
  await RegistryOutlet.findBy({})
  // @ts-expect-error Both keys must be supplied.
  await RegistryStore.create({ domain: 'shop.example' })
  // @ts-expect-error Only strings are accepted as lookup values.
  await RegistryStore.findBy({ market: 1, domain: 'shop.example' })
  const extra = { market: 'CA', domain: 'shop.example', other: 'extra' }
  // @ts-expect-error Extra keys are refused even in a variable.
  await store.rename(extra)
  // @ts-expect-error Declare lookup with as const to keep the field names.
  await Widened.create({ domain: 'shop.example' })
}

void calls
