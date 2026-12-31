import type * as Worker from './worker.js'

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database
    }

    interface GlobalProps {
      mainModule: typeof Worker
      durableNamespaces:
        | 'Counter'
        | 'Empty'
        | 'Library'
        | 'Outlet'
        | 'Store'
        | 'WakeStore'
        | 'RegistryStore'
        | 'RegistryOutlet'
        | 'RegistryBroken'
    }
  }
}
