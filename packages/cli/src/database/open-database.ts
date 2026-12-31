import { Miniflare } from 'miniflare'
import { databaseBinding, defaultDatabase } from './binding.js'

export type LocalDatabase = Awaited<ReturnType<Miniflare['getD1Database']>>

interface Options {
  readonly worker: {
    readonly name: string
    readonly compatibilityDate: string
    readonly compatibilityFlags?: readonly string[] | undefined
  }
  readonly id?: string | undefined
  /** Where the database lives. Without it, the database is blank and temporary. */
  readonly folder?: string
}

/** Opens a local D1 database outside a Worker. */
export async function openDatabase({ worker, id, folder }: Options): Promise<{
  database: LocalDatabase
  close: () => Promise<void>
}> {
  const miniflare = new Miniflare({
    ...(folder !== undefined && { resourcePersistencePath: folder }),
    workers: [
      {
        config: {
          name: worker.name,
          compatibilityDate: worker.compatibilityDate,
          compatibilityFlags: [...(worker.compatibilityFlags ?? [])],
          env: { [databaseBinding]: { ...defaultDatabase, id } },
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
    const database = await miniflare.getD1Database(databaseBinding)

    return { database, close: () => miniflare.dispose() }
  } catch (error) {
    await miniflare.dispose()
    throw error
  }
}
