import { Miniflare } from 'miniflare'
import { workerSettings } from '../worker-settings.js'
import { databaseBinding, defaultDatabase } from './binding.js'

export type LocalDatabase = Awaited<ReturnType<Miniflare['getD1Database']>>

interface Options {
  readonly worker: {
    readonly name: string
    readonly compatibilityDate: string
    readonly compatibilityFlags?: readonly string[] | undefined
  }
  readonly id?: string | undefined
  /** Where the database lives. */
  readonly folder: string
}

/** Opens the application's local D1 database outside a Worker. */
export async function openDatabase({ worker, id, folder }: Options): Promise<{
  database: LocalDatabase
  close: () => Promise<void>
}> {
  const { databases, close } = await open(worker, [id], folder)

  return { database: databases[0], close }
}

/** Opens two temporary databases in one process, which starts slowly. */
export function openBlankDatabases(): Promise<{
  databases: readonly [LocalDatabase, LocalDatabase]
  close: () => Promise<void>
}> {
  return open({ name: 'blank', ...workerSettings }, ['first', 'second'])
}

type DatabasesOf<Ids extends readonly unknown[]> = {
  readonly [Index in keyof Ids]: LocalDatabase
}

async function open<const Ids extends readonly (string | undefined)[]>(
  worker: Options['worker'],
  ids: Ids,
  folder?: string,
): Promise<{ databases: DatabasesOf<Ids>; close: () => Promise<void> }> {
  const bindings = ids.map((_, index) => `${databaseBinding}${index || ''}`)

  const miniflare = new Miniflare({
    ...(folder !== undefined && { resourcePersistencePath: folder }),
    workers: [
      {
        config: {
          name: worker.name,
          compatibilityDate: worker.compatibilityDate,
          compatibilityFlags: [...(worker.compatibilityFlags ?? [])],
          env: Object.fromEntries(
            bindings.map((binding, index) => [
              binding,
              { ...defaultDatabase, id: ids[index] },
            ]),
          ),
          manifest: {
            mainModule: 'worker.js',
            modules: {
              'worker.js': { type: 'esm', contents: 'export default {}' },
            },
          },
        },
      },
    ],
  })

  try {
    const databases = await Promise.all(
      bindings.map((binding) => miniflare.getD1Database(binding)),
    )

    return {
      databases: databases as unknown as DatabasesOf<Ids>,
      close: () => miniflare.dispose(),
    }
  } catch (error) {
    await miniflare.dispose()
    throw error
  }
}
