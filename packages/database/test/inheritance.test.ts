import { beforeEach, expect, it } from 'vitest'
import {
  Model,
  type Updates,
  belongsTo,
  hasMany,
  string,
} from '../src/index.js'
import { d1 } from './d1.js'
import { createTables } from './support/tables.js'

class ApplicationModel extends Model {
  #saves = 0

  static lookup<M extends Model>(
    this: (new (values: never) => M) & Pick<typeof Model, 'find'>,
    id: number,
  ): Promise<M> {
    return this.find(id)
  }

  get saves(): number {
    return this.#saves
  }

  modelName(): string {
    return this.constructor.name
  }

  override async save(): Promise<void> {
    this.#saves += 1
    await super.save()
  }
}

class Article extends ApplicationModel.fields({ title: string().required() }) {
  comments: string[] = []
  #originalTitle = this.title
  readonly titleLength: number

  constructor(values: { title: string }) {
    super(values)
    this.titleLength = values.title.length
  }

  get originalTitle(): string {
    return this.#originalTitle
  }

  rename(title: string): Promise<void> {
    return this.update({ title })
  }

  override async save(): Promise<void> {
    this.title = this.title.trim()
    await super.save()
  }
}

beforeEach(async () => {
  await d1.prepare('DROP TABLE IF EXISTS articles').run()

  await d1
    .prepare(
      `CREATE TABLE articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`,
    )
    .run()
})

it('hydrates subclass constructors, private state and class fields from the row', async () => {
  const created = await Article.create({ title: '  Example  ' })
  expect(created).toMatchObject({ title: 'Example', saves: 1 })

  const article = await Article.lookup(created.id)

  expect(article).toBeInstanceOf(Article)
  expect(article).toBeInstanceOf(ApplicationModel)
  expect(article.modelName()).toBe('Article')

  expect(article).toMatchObject({
    originalTitle: 'Example',
    titleLength: 7,
    comments: [],
    saves: 0,
  })

  article.comments.push('A comment')
  expect(JSON.parse(JSON.stringify(article))).not.toHaveProperty('comments')

  await article.rename('  Revised  ')

  expect(article).toMatchObject({ title: 'Revised', saves: 1 })
  expect((await Article.find(created.id)).title).toBe('Revised')
  expect(await article.reload()).toBe(article)
  expect(article.comments).toEqual(['A comment'])
})

it('lets a base class add to update()', async () => {
  const updates: unknown[] = []

  abstract class LoggedModel extends Model {
    override async update(values: Updates<this>): Promise<void> {
      updates.push(values)
      await super.update(values)
    }
  }

  class Article extends LoggedModel.fields({ title: string() }) {
    rename(title: string): Promise<void> {
      return this.update({ title })
    }
  }

  const article = await Article.create({ title: 'One' })
  await article.update({ title: 'Two' })
  await article.rename('Three')

  expect(updates).toEqual([{ title: 'Two' }, { title: 'Three' }])
  expect((await Article.find(article.id)).title).toBe('Three')
})

it('does not use the query methods that a model overrides', async () => {
  const refuse = (): never => {
    throw new Error('Piston called a method of the application.')
  }

  abstract class OwnQueries extends Model {
    static override where = refuse
    static override order = refuse
    static override limit = refuse
    static override include = refuse
    static override find = refuse
    static override first = refuse
    static override count = refuse
  }

  class Author extends OwnQueries.fields({ name: string() }) {
    books = hasMany<Book>(() => Book, { onDelete: 'delete' })
  }

  class Book extends OwnQueries.fields({
    author: belongsTo<Author>(() => Author),
  }) {}

  Object.assign(Author, { where: refuse, find: refuse, first: refuse })
  Object.assign(Book, { where: refuse, find: refuse, first: refuse })
  await createTables({ Author, Book })
  const author = await Author.create({ name: 'Ada' })
  const book = await Book.create({ authorId: author.id })

  expect((await book.author)?.name).toBe('Ada')
  expect(await author.books).toHaveLength(1)
  await expect(book.update({ authorId: 9 })).rejects.toThrow('Does not exist')
  await author.destroy()
  await expect(book.reload()).rejects.toThrow('was not found')
})
