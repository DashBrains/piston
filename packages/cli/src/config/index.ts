import {
  type InferEnv,
  type UnwrapConfig,
  type WorkerConfig,
} from '@cloudflare/config/public'
import { workerSettings } from '../worker-settings.js'

export { bindings } from '@cloudflare/config/public'

type WorkerOptions = Omit<WorkerConfig, keyof typeof workerSettings> &
  Partial<Pick<WorkerConfig, keyof typeof workerSettings>>

/** Supplies Piston's runtime settings before Cloudflare validates the Worker. */
export function defineWorker<const Options extends WorkerOptions>(
  options: Options,
): typeof workerSettings & Options {
  return { ...workerSettings, ...options }
}

/** The types of the bindings that `cloudflare.config.ts` declares. */
export type ConfigEnv<Config> =
  UnwrapConfig<Config> extends { worker?: infer Worker }
    ? InferEnv<UnwrapConfig<Worker>>
    : Record<never, never>
