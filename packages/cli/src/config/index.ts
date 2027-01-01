import {
  type InferEnv,
  type UnwrapConfig,
  type WorkerConfig,
} from '@cloudflare/config/public'
import { workerSettings } from '../worker-settings.js'

export { bindings, defineConfig } from '@cloudflare/config/public'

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

type IsAny<T> = 0 extends 1 & T ? true : false
type OmittedBinding = false | null | undefined

type WorkerEnv<Worker> =
  IsAny<Worker> extends true
    ? never
    : Worker extends { readonly env?: infer Env }
      ? IsAny<Env> extends true
        ? never
        : Env extends object
          ? Env
          : never
      : never

type KeysOfUnion<T> = T extends unknown ? keyof T : never

type UnionProperty<T, Key extends PropertyKey> = T extends unknown
  ? Key extends keyof T
    ? T[Key]
    : never
  : never

type R2BindingKeys<Env> = [Env] extends [never]
  ? never
  : {
      [Key in KeysOfUnion<Env> & string]: string extends Key
        ? never
        : IsAny<UnionProperty<Env, Key>> extends true
          ? never
          : [Exclude<UnionProperty<Env, Key>, OmittedBinding>] extends [never]
            ? never
            : Exclude<UnionProperty<Env, Key>, OmittedBinding> extends {
                  readonly type: 'r2'
                }
              ? Key
              : never
    }[KeysOfUnion<Env> & string]

/** The names of R2 bucket bindings that `cloudflare.config.ts` declares. */
export type ConfigBucketNames<Config> =
  IsAny<Config> extends true
    ? never
    : UnwrapConfig<Config> extends { readonly worker?: infer Worker }
      ? R2BindingKeys<WorkerEnv<UnwrapConfig<Worker>>>
      : never
