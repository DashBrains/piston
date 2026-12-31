import * as core from '@pistonjs/core'
import * as database from '@pistonjs/database'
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

const app = core.routes((r) => {
  r.get('/binding', async (c) =>
    c.json({
      hasEnvBinding: 'Counter' in c.env || 'Library' in c.env,
      count: await CounterClass.named('worker').add(1),
    }),
  )

  r.get('/remote/:kind', (c) => LibraryClass.get().fail(c.req.param('kind')))
  r.get('/local/:kind', (c) => fail(c.req.param('kind')))
})

export default {
  fetch: app.fetch,
} satisfies ExportedHandler
