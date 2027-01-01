import { type WorkerConfig } from '@cloudflare/vite-plugin'
import { type Plugin } from 'vite'

export const settingsPlugin = 'piston:packages'

/** What `piston deploy` reads from Piston's plugin after a build. */
export interface SettingsPluginApi {
  /** The job queue bindings whose names Piston chose, not the application. */
  defaultQueues(): readonly string[]
}

export function queuesWithoutName(env: WorkerConfig['env']): string[] {
  return ['JOBS', 'FAILED_JOBS'].filter((binding) => {
    const declared = env?.[binding]

    return declared?.type !== 'queue' || declared.name === undefined
  })
}

export function readDefaultQueues(
  plugins: readonly Plugin[],
): ReadonlySet<string> {
  const plugin: Plugin<SettingsPluginApi> | undefined = plugins.find(
    ({ name }) => name === settingsPlugin,
  )

  return new Set(plugin?.api?.defaultQueues())
}
