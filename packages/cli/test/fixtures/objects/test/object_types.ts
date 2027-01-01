import {
  type DurableObject as CloudflareDurableObject,
  exports,
} from 'cloudflare:workers'

async function objectTypes(): Promise<void> {
  const shared = await Counter.get().add(1)
  const count: number = shared.count
  const memory: number = shared.memory
  void [count, memory]

  const nativeStub = exports.Counter.getByName('room-a')
  const fromNative: { count: number; memory: number } = await nativeStub.add(2)
  void fromNative

  const category = await Store.named('shop-a').addCategory('Books')
  const categoryName: string = category.name
  const storeStub = exports.Store.getByName('shop-a')
  const storeProducts = await storeStub.products()
  const firstCategoryName: string | undefined = storeProducts[0]?.category.name
  void [categoryName, firstCategoryName]

  const response: Promise<Response> = exports.default.fetch('https://app.test/')
  void response

  const inspected: number | undefined = await runInObject(
    Counter,
    (counter) => {
      const value = counter.ctx.storage.kv.get<number>('count')
      const kind: string = counter.roomKind()
      void kind

      return value
    },
  )

  const namedInspected: string = await runInObject(
    Counter,
    'room-a',
    (counter) => counter.cachedLabel('ok'),
  )

  const sharedTimers: Promise<void> = runTimers(Counter)
  const namedTimers: Promise<void> = runTimers(Store, 'shop-a')

  void [inspected, namedInspected, sharedTimers, namedTimers]

  // Explicit import from cloudflare:workers keeps Cloudflare's own DurableObject.
  type NativeCheck = NativeObject extends CloudflareDurableObject ? true : false
  const nativeCheck: NativeCheck = true
  void nativeCheck

  // @ts-expect-error Cloudflare's DurableObject has no Piston get() method.
  NativeObject.get()

  // @ts-expect-error ApplicationObject is not exported as a Durable Object namespace.
  void exports.ApplicationObject

  // @ts-expect-error BaseRoom is abstract and not exported as a Durable Object namespace.
  void exports.BaseRoom
}

void objectTypes
