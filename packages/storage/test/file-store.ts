import { Model } from '@pistonjs/database'
import { objectTables } from '@pistonjs/database/objects'
import { DurableObject } from 'cloudflare:workers'
import { file, removeUnusedFiles } from '../src/fields/index.js'
import { bucket } from '../src/index.js'
import { pdf } from './file-fixture.js'

class Document extends Model.fields({ file: file().required() }) {}
class ArchivedDocument extends Model.fields({ file: file().required() }) {}

const tables = objectTables(
  { name: 'FileStore', models: [Document, ArchivedDocument] },
  [
    {
      name: 'create_documents',
      queries: [
        'CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
        'CREATE TABLE archived_documents (id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
      ],
    },
  ],
)

export class FileStore extends DurableObject<unknown> {
  constructor(ctx: DurableObjectState, environment: unknown) {
    super(ctx, environment)
    tables.open(ctx.storage)
  }

  create(): Promise<{ id: number; key: string | undefined }> {
    return tables.run(this.ctx.storage, this.ctx.id, async () => {
      const document = await Document.create({ file: pdf('object') })

      return { id: document.id, key: document.file.key }
    })
  }

  replace(id: number): Promise<string | undefined> {
    return tables.run(this.ctx.storage, this.ctx.id, async () => {
      const document = await Document.find(id)
      await document.update({ file: pdf('replaced') })

      return document.file.key
    })
  }

  destroy(id: number): Promise<void> {
    return tables.run(this.ctx.storage, this.ctx.id, async () => {
      await (await Document.find(id)).destroy()
    })
  }

  changeInTransaction(
    id: number,
    action: 'replace' | 'copy' | 'destroy',
    outcome: 'throw' | 'rollback' | 'commit',
    nested = false,
  ): Promise<{ result: string; originalExists: boolean }> {
    const { storage } = this.ctx

    return tables.run(storage, this.ctx.id, () =>
      storage.transaction(async (txn) => {
        const document = await Document.find(id)
        const key = document.file.key ?? ''

        const change = async () => {
          if (action === 'destroy') return document.destroy()
          if (action === 'replace')
            return document.update({ file: pdf('replaced') })

          const copied = await Document.create({ file: document.file })
          await document.update({ file: copied.file })
        }

        if (nested) {
          await storage.transaction(async (inner) => {
            await change()

            if (outcome === 'rollback') inner.rollback()
          })
        } else {
          await change()
        }

        const originalExists = (await bucket().head(key)) !== null

        if (outcome === 'throw') throw new Error('Cancel the change')
        if (!nested && outcome === 'rollback') txn.rollback()

        return { result: 'callback result', originalExists }
      }),
    )
  }

  /** Starts the change before the transaction that it then becomes part of. */
  async changeBesideTransaction(
    id: number,
    action: 'replace' | 'destroy',
  ): Promise<void> {
    const { promise: opened, resolve: open } = Promise.withResolvers<void>()

    const change = tables.run(this.ctx.storage, this.ctx.id, async () => {
      const document = await Document.find(id)
      await opened

      await (action === 'replace'
        ? document.update({ file: pdf('replaced') })
        : document.destroy())
    })

    await this.ctx.storage.transaction(async (txn) => {
      open()
      await change
      txn.rollback()
    })
  }

  /** The transaction is open before Piston gives the models their storage. */
  async replaceAndRollBack(id: number): Promise<void> {
    await this.ctx.storage.transaction(async (txn) => {
      await this.replace(id)
      txn.rollback()
    })
  }

  clean(): Promise<number> {
    return tables.run(this.ctx.storage, this.ctx.id, () =>
      removeUnusedFiles(Document),
    )
  }

  cleanInTransaction(id: number): Promise<void> {
    const { storage } = this.ctx

    return tables.run(storage, this.ctx.id, () =>
      storage.transaction(async (txn) => {
        storage.sql.exec('DELETE FROM documents WHERE id = ?', id)

        try {
          await removeUnusedFiles(Document)
        } finally {
          txn.rollback()
        }
      }),
    )
  }

  read(id: number): Promise<string> {
    return tables.run(this.ctx.storage, this.ctx.id, async () =>
      (await Document.find(id)).file.text(),
    )
  }
}
