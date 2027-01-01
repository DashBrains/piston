import * as core from '@pistonjs/core'
import { answerInside, channelErrors } from '@pistonjs/core/routing'
import * as database from '@pistonjs/database'
import { objectTables } from '@pistonjs/database/objects'
import {
  InsideDenied,
  TenantStore as TenantStoreClass,
  drawInsideRoutes,
  tenantStoreMigrations,
} from './inside-fixture.js'
import {
  Empty as EmptyClass,
  Outlet as OutletClass,
  Store as StoreClass,
  storeMigrations,
} from './store.js'
import { WakeStore as WakeStoreClass, wakeTables } from './wake-store.js'
import {
  ChannelRoom as ChannelRoomClass,
  channelClasses,
  drawChannelRoutes,
} from './channel-fixture.js'
import { Counter as CounterClass } from './counter.js'
import {
  Library as LibraryClass,
  ImportFailed,
  LimitReached,
  PlainFailure,
  fail,
} from './library.js'
import {
  RegistryBroken as RegistryBrokenClass,
  RegistryOutlet as RegistryOutletClass,
  RegistryStore as RegistryStoreClass,
  brokenTables,
  registryStoreTables,
} from './registry-store.js'
import {
  TimerRegistryStore as TimerRegistryStoreClass,
  TimerStore as TimerStoreClass,
  TimerWakeStore as TimerWakeStoreClass,
  timerRegistryTables,
  timerStoreTables,
  timerWakeTables,
} from './timer-store.js'
import {
  exportDurableObject,
  registerObjectErrors,
} from '@pistonjs/objects/worker'
import { registerObjects } from '@pistonjs/objects/registry'

registerObjects(
  TenantStoreClass,
  RegistryBrokenClass,
  RegistryOutletClass,
  RegistryStoreClass,
  TimerRegistryStoreClass,
)

registerObjectErrors(core, database, {
  InsideDenied,
  LimitReached,
  ImportFailed,
  PlainFailure,
})

const channels = {
  ...channelErrors,
  byName: (name: string) => channelClasses[name],
}

export const ChannelRoom = exportDurableObject(ChannelRoomClass, {
  answer: answerInside,
  channels,
})
export const Counter = exportDurableObject(CounterClass)
export const Library = exportDurableObject(LibraryClass)
export const Empty = exportDurableObject(EmptyClass, {
  tables: objectTables(EmptyClass, []),
})
export const Outlet = exportDurableObject(OutletClass, {
  tables: objectTables(OutletClass, storeMigrations),
})
export const Store = exportDurableObject(StoreClass, {
  answer: answerInside,
  tables: objectTables(StoreClass, storeMigrations),
})
export const TenantStore = exportDurableObject(TenantStoreClass, {
  answer: answerInside,
  tables: objectTables(TenantStoreClass, tenantStoreMigrations),
  channels,
})
export const WakeStore = exportDurableObject(WakeStoreClass, {
  tables: wakeTables,
})
export const RegistryStore = exportDurableObject(RegistryStoreClass, {
  tables: registryStoreTables,
})
export const RegistryOutlet = exportDurableObject(RegistryOutletClass)
export const RegistryBroken = exportDurableObject(RegistryBrokenClass, {
  tables: brokenTables,
})
export const TimerStore = exportDurableObject(TimerStoreClass, {
  tables: timerStoreTables,
})
export const TimerWakeStore = exportDurableObject(TimerWakeStoreClass, {
  tables: timerWakeTables,
})
export const TimerRegistryStore = exportDurableObject(TimerRegistryStoreClass, {
  tables: timerRegistryTables,
})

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

  drawInsideRoutes(r)
  drawChannelRoutes(r)
})

export default {
  fetch: app.fetch,
} satisfies ExportedHandler
