import { DurableObject } from 'cloudflare:workers'

export default {
  fetch: () => new Response(null, { status: 404 }),
}

export { FileStore } from './file-store.js'

export class CacheSource extends DurableObject {
  object(): Record<'count', number> {
    return { count: 1 }
  }

  array(): number[] {
    return [1, 2]
  }
}
