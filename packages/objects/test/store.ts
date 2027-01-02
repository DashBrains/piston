import {
  Model,
  type Query,
  belongsTo,
  db,
  hasMany,
  string,
} from '@pistonjs/database'
import { type ObjectMigration } from '@pistonjs/database/objects'
import { type ObjectResult, DurableObject } from '@pistonjs/objects'

type Text = ReturnType<typeof string>
type RequiredText = ReturnType<Text['required']>
type ProductParent = ReturnType<
  ReturnType<typeof belongsTo<Product>>['required']
>
type PartParent = ReturnType<ReturnType<typeof belongsTo<Part>>['required']>

const ProductModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      title: ReturnType<RequiredText['unique']>
      secret: ReturnType<Text['hidden']>
    }
  >
> = Model.fields({
  title: string().required().unique(),
  secret: string().hidden(),
})

export class Product extends ProductModel {
  parts: ReturnType<typeof hasMany<Part>> = hasMany(() => Part, {
    onDelete: 'delete',
  })
}

const PartModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      product: ProductParent
      title: RequiredText
    }
  >
> = Model.fields({
  product: belongsTo(() => Product).required(),
  title: string().required(),
})

export class Part extends PartModel {}

const InspectionModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      part: PartParent
    }
  >
> = Model.fields({ part: belongsTo(() => Part).required() })

class Inspection extends InspectionModel {}

const AccountModel: ReturnType<
  typeof Model.fields<
    typeof Model,
    {
      name: RequiredText
    }
  >
> = Model.fields({ name: string().required() })

export class Account extends AccountModel {}

export const storeMigrations = [
  {
    name: '20261231080000_create_products.sql',
    queries: [
      'CREATE TABLE products (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL UNIQUE, secret TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
      'CREATE TABLE parts (id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER NOT NULL REFERENCES products (id), title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
      'CREATE TABLE inspections (id INTEGER PRIMARY KEY AUTOINCREMENT, part_id INTEGER NOT NULL REFERENCES parts (id), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)',
    ],
  },
] satisfies readonly ObjectMigration[]

abstract class StoreObject extends DurableObject {
  static override models = [Product, Part, Inspection]

  readonly #firstCount = Product.count()
  readonly #release = Promise.withResolvers<void>()
  #arrived = false
  readonly #constructorCount: Promise<number>

  constructor(ctx: DurableObjectState, env: Cloudflare.Env) {
    super(ctx, env)
    this.#constructorCount = Product.count()
    // Both queries are synchronous in SQLite, but their public API is async.
    ctx.waitUntil(Promise.all([this.#firstCount, this.#constructorCount]))
  }

  countsAtWake(): Promise<number[]> {
    return Promise.all([this.#firstCount, this.#constructorCount])
  }

  products(): Query<Product> {
    return Product.order('id')
  }

  add(title: string): Promise<Product> {
    return Product.create({ title, secret: 'hidden' })
  }

  appendTitle(id: number, suffix: string): Promise<void> {
    return this.transaction(async () => {
      const product = await Product.find(id)
      await scheduler.wait(5)
      await product.update({ title: product.title + suffix })
    })
  }

  change(id: number, title: string): Promise<void> {
    return Product.find(id).then((record) => record.update({ title }))
  }

  async addPart(productId: number): Promise<void> {
    await Part.create({ productId, title: 'A part' })
  }

  async addInspection(partId: number): Promise<void> {
    await Inspection.create({ partId })
  }

  async destroy(id: number): Promise<void> {
    await (await Product.find(id)).destroy()
  }

  async removeInspection(): Promise<void> {
    await (await Inspection.find(1)).destroy()
  }

  cachedProducts(): Promise<ObjectResult<Product[]>> {
    return this.cached('products', '1 day', () => this.products())
  }

  async accounts(): Promise<string[]> {
    const account = await Account.create({ name: 'D1 account' })
    const records = await db().select().from(Account.table)

    return records.filter(({ id }) => id === account.id).map(({ name }) => name)
  }

  async interleave(): Promise<Product[]> {
    await Product.count()
    this.#arrived = true
    await this.#release.promise

    return this.products()
  }

  getArrival(): boolean {
    return this.#arrived
  }

  release(): void {
    this.#release.resolve()
  }

  readFromEmpty(): Promise<number> {
    return Empty.get().countProducts()
  }

  override async fetch(): Promise<Response> {
    return Response.json(await this.products())
  }

  override async alarm(): Promise<void> {
    await this.add('alarm')
  }

  override async webSocketMessage(
    _socket: WebSocket,
    message: string | ArrayBuffer,
  ): Promise<void> {
    await this.add(String(message))
  }

  override async webSocketClose(): Promise<void> {
    await this.add('close')
  }

  override async webSocketError(): Promise<void> {
    await this.add('error')
  }
}

export class Store extends StoreObject {}
export class Outlet extends StoreObject {}

export class Empty extends DurableObject {
  countProducts(): Promise<number> {
    return Product.count()
  }
}
