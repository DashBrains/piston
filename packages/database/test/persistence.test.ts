import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Model, RecordNotFound, datetime, db, string } from '../src/index.js'
import { d1 } from './d1.js'

class Post extends Model.fields({
  title: string().required(),
  body: string(),
  publishedAt: datetime(),
}) {}

const creationTime = new Date('2026-12-27T10:15:30.123Z')
const updateTime = new Date('2026-12-28T11:16:31.234Z')

beforeEach(async () => {
  await d1.prepare('DROP TABLE IF EXISTS posts').run()

  await d1
    .prepare(
      `CREATE TABLE posts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL, body TEXT, published_at INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`,
    )
    .run()

  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(creationTime)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('record persistence', () => {
  it('creates a record and finds it by numeric and decimal text IDs', async () => {
    const post = await Post.create({ title: 'One' })

    expect(post.id).toBe(1)
    expect(await Post.find(post.id)).toEqual(post)
    expect(await Post.find(String(post.id))).toEqual(post)
  })

  it('fails an insert that returns no row and can retry the same record', async () => {
    await d1
      .prepare(
        `CREATE TRIGGER skip_ignored BEFORE INSERT ON posts
        WHEN NEW.title = 'Ignored' BEGIN SELECT RAISE(IGNORE); END`,
      )
      .run()

    const post = new Post({ title: 'Ignored' })

    await expect(post.save()).rejects.toThrow(
      'Post insert did not return a record.',
    )

    post.title = 'Saved'
    await post.save()

    expect((await Post.find(post.id)).title).toBe('Saved')
  })

  it.each(['1abc', '-1', '1e3', '', Number.MAX_SAFE_INTEGER + 1, 42])(
    'reports a missing record for ID %j',
    async (id) => {
      await Post.create({ title: 'One' })

      await expect(Post.find(id)).rejects.toBeInstanceOf(RecordNotFound)
      await expect(Post.find(id)).rejects.toMatchObject({ model: 'Post', id })
    },
  )

  it('sends no query and keeps updatedAt on a no-op save', async () => {
    const post = await Post.create({ title: 'One', publishedAt: creationTime })
    post.publishedAt = new Date(creationTime)
    vi.setSystemTime(updateTime)
    const prepare = vi.spyOn(d1, 'prepare')

    await post.save()

    expect(prepare).not.toHaveBeenCalled()
    expect(post.updatedAt).toEqual(creationTime)

    await Post.find(post.id)

    expect(prepare).toHaveBeenCalledTimes(1)
  })

  it('writes only changed fields, including null, and refreshes the timestamps', async () => {
    const post = await Post.create({ title: 'Before', body: 'Old body' })
    vi.setSystemTime(updateTime)

    await db()
      .update(Post.table)
      .set({ title: 'Elsewhere' })
      .where(eq(Post.table.id, post.id))

    post.body = null
    await post.save()

    expect(await Post.find(post.id)).toMatchObject({
      title: 'Elsewhere',
      body: null,
      createdAt: creationTime,
      updatedAt: updateTime,
    })

    expect(post).toMatchObject({
      title: 'Elsewhere',
      body: null,
      createdAt: creationTime,
      updatedAt: updateTime,
    })
  })

  it('writes a replacement Date and detects in-place Date mutations', async () => {
    const post = await Post.create({ title: 'One', publishedAt: creationTime })

    post.publishedAt = new Date(updateTime)
    await post.save()
    expect((await Post.find(post.id)).publishedAt).toEqual(updateTime)

    post.publishedAt.setUTCMilliseconds(777)
    await post.save()

    expect((await Post.find(post.id)).publishedAt?.getUTCMilliseconds()).toBe(
      777,
    )
  })

  it('keeps an edit made while a save runs, and writes it on the next save', async () => {
    const post = await Post.create({ title: 'One' })
    post.title = 'Two'
    const saving = post.save()
    post.title = 'Three'
    await saving

    expect(post.title).toBe('Three')
    expect((await Post.find(post.id)).title).toBe('Two')

    await post.save()
    expect((await Post.find(post.id)).title).toBe('Three')
  })

  it('reloads the same record and discards unsaved changes', async () => {
    const post = await Post.create({ title: 'One' })
    const other = await Post.find(post.id)
    await other.update({ title: 'Two' })
    post.title = 'Unsaved'

    expect(await post.reload()).toBe(post)
    expect(post.title).toBe('Two')
  })

  it('reports a missing record on update, reload and destroy after another instance deletes it', async () => {
    const post = await Post.create({ title: 'One' })
    const other = await Post.find(post.id)
    await other.destroy()

    await expect(post.update({ title: 'Changed' })).rejects.toBeInstanceOf(
      RecordNotFound,
    )

    await expect(post.reload()).rejects.toBeInstanceOf(RecordNotFound)
    await expect(post.destroy()).rejects.toBeInstanceOf(RecordNotFound)
  })

  it('keeps the ID after destroy and refuses to save the destroyed instance', async () => {
    const post = await Post.create({ title: 'One' })
    const id = post.id
    await post.destroy()

    expect(post.id).toBe(id)
    await expect(Post.find(id)).rejects.toBeInstanceOf(RecordNotFound)
    await expect(post.save()).rejects.toBeInstanceOf(RecordNotFound)

    await expect(post.update({ title: 'Changed' })).rejects.toBeInstanceOf(
      RecordNotFound,
    )

    await expect(post.reload()).rejects.toBeInstanceOf(RecordNotFound)
    await expect(post.destroy()).rejects.toBeInstanceOf(RecordNotFound)
    expect((await Post.create({ title: 'Two' })).id).toBeGreaterThan(id)
  })

  it('rejects reload and destroy before the first save', async () => {
    const post = new Post({ title: 'One' })
    const prepare = vi.spyOn(d1, 'prepare')

    await expect(post.reload()).rejects.toThrow('Post has not been saved.')
    await expect(post.destroy()).rejects.toThrow('Post has not been saved.')
    expect(prepare).not.toHaveBeenCalled()
  })

  it('serializes fields, ID and dates as JSON', async () => {
    const post = await Post.create({ title: 'One', publishedAt: updateTime })

    expect(JSON.parse(JSON.stringify(post))).toEqual({
      id: post.id,
      title: 'One',
      body: null,
      publishedAt: updateTime.toISOString(),
      createdAt: creationTime.toISOString(),
      updatedAt: creationTime.toISOString(),
    })
  })
})
