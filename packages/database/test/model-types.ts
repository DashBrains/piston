import { eq } from 'drizzle-orm'
import { expectTypeOf } from 'vitest'
import { z } from 'zod'
import {
  Model,
  type Updates,
  boolean,
  belongsTo,
  datetime,
  db,
  float,
  integer,
  string,
  text,
} from '../src/index.js'

class ApplicationModel<T> extends Model {
  static readonly category = 'application' as const

  static lookup<M extends Model>(
    this: (new (values: never) => M) & Pick<typeof Model, 'find'>,
    id: number,
  ): Promise<M> {
    return this.find(id)
  }

  echo(value: T): T {
    return value
  }

  static list<K>(value: K): K[] {
    return [value]
  }

  override async save(): Promise<void> {
    await super.save()
  }

  override async update(values: Updates<this>): Promise<void> {
    await super.update(values)
  }

  isNewerThan(other: Model): boolean {
    // @ts-expect-error records cannot assign an ID in a base class either.
    this.id = other.id

    return this.createdAt > other.updatedAt
  }
}

class TextModel extends ApplicationModel<string> {}

class Post extends TextModel.fields({
  title: string().required(),
  body: text(),
  views: integer().default(0),
  score: float(),
  published: boolean().default(() => false),
  publishedAt: datetime(),
}) {
  rename(title: string): Promise<void> {
    // @ts-expect-error summary is not a field.
    void this.update({ summary: 'Extra' })

    return this.update({ title })
  }

  get headline(): string {
    return this.title.toUpperCase()
  }

  override echo(value: string): string {
    return super.echo(value).trim()
  }

  override async save(): Promise<void> {
    await super.save()
  }
}

type PostRow = typeof Post.table.$inferSelect

expectTypeOf<PostRow>().toEqualTypeOf<{
  id: number
  title: string
  body: string | null
  views: number
  score: number | null
  published: boolean
  publishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}>()

const post = new Post({ title: 'A post' })
expectTypeOf(post.title).toEqualTypeOf<string>()
expectTypeOf(post.body).toEqualTypeOf<string | null>()
expectTypeOf(post.views).toEqualTypeOf<number>()
expectTypeOf(post.published).toEqualTypeOf<boolean>()
expectTypeOf(post.publishedAt).toEqualTypeOf<Date | null>()
expectTypeOf(post.id).toEqualTypeOf<number>()
expectTypeOf(post.createdAt).toEqualTypeOf<Date>()
expectTypeOf(post.updatedAt).toEqualTypeOf<Date>()
expectTypeOf(post.echo).toEqualTypeOf<(value: string) => string>()
expectTypeOf(post.headline).toEqualTypeOf<string>()
expectTypeOf(Post.category).toEqualTypeOf<'application'>()
expectTypeOf(Post.list(1)).toEqualTypeOf<number[]>()
expectTypeOf(Post.lookup(1)).toEqualTypeOf<Promise<Post>>()
expectTypeOf(Post.find('1')).toEqualTypeOf<Promise<Post>>()
expectTypeOf(Post.find<Post>(1)).toEqualTypeOf<Promise<Post>>()

expectTypeOf(Post.create({ title: 'A post', body: null })).toEqualTypeOf<
  Promise<Post>
>()

expectTypeOf(
  Post.create({ title: 'A post', views: 2, published: true }),
).toEqualTypeOf<Promise<Post>>()

expectTypeOf(post.update({ body: null, views: 0 })).toEqualTypeOf<
  Promise<void>
>()

expectTypeOf(post.reload()).toEqualTypeOf<Promise<Post>>()

const query = db()
  .select()
  .from(Post.table)
  .where(eq(Post.table.title, 'A post'))

expectTypeOf(query.all()).toEqualTypeOf<Promise<PostRow[]>>()

expectTypeOf(post.toJSON()).toEqualTypeOf<{
  id: number
  title: string
  body: string | null
  views: number
  score: number | null
  published: boolean
  publishedAt: Date | null
  createdAt: Date
  updatedAt: Date
}>()

class Entry extends TextModel.fields({
  post: belongsTo(() => Post).required(),
  state: string()
    .check(z.enum(['draft', 'published']))
    .default('draft'),
  privateTitle: string().hidden().required().min(1).unique(),
  privateBody: text().required().hidden().max(200),
  privateCount: integer().hidden().check(z.literal(1)).default(1),
}) {
  override toJSON() {
    return { ...super.toJSON(), extra: 1 }
  }
}

type EntryJSON = ReturnType<Entry['toJSON']>

expectTypeOf<{ [K in keyof EntryJSON]: EntryJSON[K] }>().toEqualTypeOf<{
  id: number
  postId: number
  state: 'draft' | 'published'
  createdAt: Date
  updatedAt: Date
  extra: number
}>()

class CustomSerialization extends TextModel {
  override toJSON(): { custom: string } {
    return { custom: this.echo('custom') }
  }
}

class CustomEntry extends CustomSerialization.fields({ label: string() }) {}

expectTypeOf(new CustomEntry({}).toJSON()).toEqualTypeOf<{ custom: string }>()

// @ts-expect-error title is required when constructing a post.
new Post({})
// @ts-expect-error title is required when creating a post.
void Post.create({ body: null })
// @ts-expect-error title cannot be null.
void Post.create({ title: null })
// @ts-expect-error views has a default and cannot be null.
void Post.create({ title: 'A post', views: null })
// @ts-expect-error summary is not a field.
void Post.create({ title: 'A post', summary: 'Extra' })
// @ts-expect-error summary is not a field.
void post.update({ summary: 'Extra' })
// @ts-expect-error updates cannot set a required field to null.
void post.update({ title: null })
// @ts-expect-error summary is not a column.
void Post.table.summary
// @ts-expect-error the specialized application model expects a string.
post.echo(1)
// @ts-expect-error records cannot assign an ID.
post.id = 2
// @ts-expect-error records cannot assign their creation time.
post.createdAt = new Date()
// @ts-expect-error records cannot assign their update time.
post.updatedAt = new Date()
// @ts-expect-error the D1 client does not expose transaction in its type.
void db().transaction
// @ts-expect-error only a text can be empty.
integer().required({ allowEmpty: true })
