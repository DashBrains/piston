import * as database from '@pistonjs/database'
import { expect, test } from 'vitest'
import { namesByPackage } from '../../../../src/autoload/piston-names.js'

test('a model creates, finds, updates, reloads and destroys a row', async () => {
  const publishedAt = new Date('2026-12-30T12:00:00Z')
  const post = await Post.create({ title: 'A post', publishedAt })

  expect(await Post.find(String(post.id))).toMatchObject({
    title: 'A post',
    body: null,
    publishedAt,
  })

  await post.update({ body: 'The text' })
  post.title = 'New title'
  await post.save()
  post.title = 'Unsaved title'

  expect(await post.reload()).toMatchObject({
    title: 'New title',
    body: 'The text',
  })

  await post.destroy()
  await expect(Post.find(post.id)).rejects.toBeInstanceOf(RecordNotFound)
})

test('every value that database exports is autoloaded', () => {
  expect([...(namesByPackage['@pistonjs/database'] ?? [])].sort()).toEqual(
    Object.keys(database).sort(),
  )
})

export function types(query: Query<Post>, updates: Updates<Post>): void {
  const exportedQuery: database.Query<Post> = query
  const exportedUpdates: database.Updates<Post> = updates
  // @ts-expect-error Query is a type-only export.
  void Query
  // @ts-expect-error Updates is a type-only export.
  void Updates
  void [exportedQuery, exportedUpdates]
}
