export interface Sample {
  readonly folder: string
  readonly file: string
  readonly code: string
  readonly sets: readonly string[]
}

export const samples: readonly Sample[] = [
  {
    folder: 'models',
    file: 'feed.ts',
    code: `import { Model } from 'pistonjs'

export class Feed extends Model('feeds', (t) => ({
  url: t.text().notNull().unique(),
  title: t.text(),
})) {
  get host() {
    return new URL(this.url).host
  }
}

const feed = await Feed.create({ url })
const recent = await Feed.where({ title: 'News' })`,
    sets: [
      'A feeds table in D1, with id, created_at and updated_at',
      'The SQL migration when a column changes',
      'The database binding and connection',
      'Column types on every record',
    ],
  },
  {
    folder: 'jobs',
    file: 'fetch-feed.ts',
    code: `import { Job } from 'pistonjs'
import { Feed } from '../models/feed'

export class FetchFeed extends Job {
  async perform(feedId: number) {
    const feed = await Feed.find(feedId)
    await feed.refresh()
  }
}

await FetchFeed.performLater(feed.id)
await FetchFeed.performIn('10 minutes', feed.id)`,
    sets: [
      'A default queue, shared by every job that names no other',
      'Five attempts, with a longer wait after each failure',
      'A record of each job that fails every attempt',
      'The consumer that decodes, runs and acknowledges messages',
    ],
  },
  {
    folder: 'objects',
    file: 'store.ts',
    code: `import { DurableObject } from 'pistonjs'
import { Product } from '../models/product'

export class Store extends DurableObject {
  static lookup = ['domain']
  static models = [Product]

  addProduct(input: NewProduct) {
    return Product.create(input)
  }
}

const store = await Store.findBy({ domain: 'acme.example' })
await store.addProduct({ name: 'Anvil' })`,
    sets: [
      'One object and one SQLite database per store',
      'A registry that finds stores by domain and lists them all',
      'Pending migrations, run when a store next wakes',
      'The binding and class export in the Worker config',
    ],
  },
  {
    folder: 'controllers',
    file: 'feeds.ts',
    code: `import { Controller } from 'pistonjs'
import { Feed } from '../models/feed'
import { feedInput } from '../inputs/feed'

export class FeedsController extends Controller {
  index() {
    return Feed.all()
  }

  show() {
    return Feed.find(this.params.id)
  }

  async create() {
    return Feed.create(await this.body(feedInput))
  }
}`,
    sets: [
      'JSON responses from returned records',
      'A 404 when a record is missing',
      'A 422 that names each invalid field',
      'Routes from one line, resources(FeedsController)',
    ],
  },
]
