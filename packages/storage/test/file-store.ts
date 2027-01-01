import { Model } from '@pistonjs/database'
import { objectTables } from '@pistonjs/database/objects'
import { DurableObject } from 'cloudflare:workers'
import { file } from '../src/fields/index.js'
import { pdf } from './file-fixture.js'

class Document extends Model.fields({ file: file().required() }) {}

const tables = objectTables({ name: 'FileStore', models: [Document] }, [
  {
    name: 'create_documents',
    queries: [
      'CREATE TABLE documents (id INTEGER PRIMARY KEY AUTOINCREMENT, file TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ],
  },
])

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
}
