import type * as Worker from './worker.js'

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database
      APP_NAME: string
    }

    interface GlobalProps {
      mainModule: typeof Worker
      durableNamespaces:
        | 'ChannelRoom'
        | 'Counter'
        | 'Empty'
        | 'Library'
        | 'Outlet'
        | 'Store'
        | 'WakeStore'
        | 'RegistryStore'
        | 'RegistryOutlet'
        | 'RegistryBroken'
        | 'TenantStore'
        | 'TimerStore'
    }
  }
}
