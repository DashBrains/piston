import { Model, string } from '@pistonjs/database'
import { type ObjectTables, objectTables } from '@pistonjs/database/objects'
import { DurableObject, type ObjectResult } from '@pistonjs/objects'

const ProductModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      title: ReturnType<ReturnType<typeof string>['required']>
    }
  >
> = Model.fields({ title: string().required() })

class RegistryProduct extends ProductModel {}

export class RegistryStore extends DurableObject {
  static readonly lookup = ['market', 'domain'] as const
  static override readonly models = [RegistryProduct]

  readonly #release = Promise.withResolvers<void>()

  currentId(): string {
    return RegistryStore.current().id
  }

  add(title: string): Promise<RegistryProduct> {
    return RegistryProduct.create({ title })
  }

  async titles(): Promise<string[]> {
    return (await RegistryProduct.order('id')).map(({ title }) => title)
  }

  async waitToWrite(): Promise<void> {
    await this.add('before')
    this.ctx.storage.kv.put('waiting', true)
    await this.#release.promise
    await this.add('after')
  }

  waiting(): boolean {
    return this.ctx.storage.kv.get('waiting') === true
  }

  release(): void {
    this.#release.resolve()
  }
}

export class RegistryOutlet extends DurableObject {
  static readonly lookup = [] as const

  async addToStore(
    domain: string,
    title: string,
  ): Promise<ObjectResult<RegistryProduct>> {
    const store = await RegistryStore.findBy({ market: 'CA', domain })

    return store.add(title)
  }
}

export class RegistryBroken extends DurableObject {
  static readonly lookup = ['domain'] as const
}

export const registryStoreTables: ObjectTables = objectTables(RegistryStore, [
  {
    name: 'products.sql',
    queries: [
      'CREATE TABLE registry_products (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ],
  },
])

export const brokenTables: ObjectTables = objectTables(RegistryBroken, [
  { name: 'broken.sql', queries: ['SELECT * FROM missing'] },
])
