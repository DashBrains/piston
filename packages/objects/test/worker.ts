import * as core from '@pistonjs/core'
import * as database from '@pistonjs/database'
import { objectTables } from '@pistonjs/database/objects'
import {
  Empty as EmptyClass,
  Outlet as OutletClass,
  Store as StoreClass,
  storeMigrations,
} from './store.js'
import { WakeStore as WakeStoreClass, wakeTables } from './wake-store.js'
import { Counter as CounterClass } from './counter.js'
import {
  Library as LibraryClass,
  ImportFailed,
  LimitReached,
  PlainFailure,
  fail,
} from './library.js'
import {
  exportDurableObject,
  registerObjectErrors,
} from '@pistonjs/objects/worker'

registerObjectErrors(core, database, {
  LimitReached,
  ImportFailed,
  PlainFailure,
})

export const Counter = exportDurableObject(CounterClass)
export const Library = exportDurableObject(LibraryClass)
export const Empty = exportDurableObject(
  EmptyClass,
  objectTables(EmptyClass, []),
)
export const Outlet = exportDurableObject(
  OutletClass,
  objectTables(OutletClass, storeMigrations),
)
export const Store = exportDurableObject(
  StoreClass,
  objectTables(StoreClass, storeMigrations),
)
export const WakeStore = exportDurableObject(WakeStoreClass, wakeTables)

const app = core.routes((r) => {
  r.get('/binding', async (c) =>
    c.json({
      hasEnvBinding: 'Counter' in c.env || 'Library' in c.env,
      count: await CounterClass.named('worker').add(1),
    }),
  )

  r.get('/remote/:kind', (c) => LibraryClass.get().fail(c.req.param('kind')))

  r.get('/wake/:name', (c) =>
    WakeStoreClass.named(c.req.param('name')).bodyAtWake(),
  )

  r.get('/local/:kind', (c) => fail(c.req.param('kind')))
})

export default {
  fetch: app.fetch,
} satisfies ExportedHandler
