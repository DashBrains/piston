import {
  ApplicationError,
  InvalidInput,
  RouteNotFound,
  routes,
} from '@pistonjs/core'
import {
  RecordHasChildren,
  RecordInvalid,
  RecordNotFound,
} from '@pistonjs/database'
import { Counter as CounterClass } from './counter.js'
import { Library as LibraryClass, LimitReached, fail } from './library.js'
import {
  exportDurableObject,
  registerObjectErrors,
} from '@pistonjs/objects/worker'

registerObjectErrors([
  ApplicationError,
  InvalidInput,
  RouteNotFound,
  RecordHasChildren,
  RecordInvalid,
  RecordNotFound,
  LimitReached,
])

export const Counter = exportDurableObject(CounterClass)
export const Library = exportDurableObject(LibraryClass)

const app = routes((r) => {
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
