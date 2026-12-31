/** Checked by `tsc`, and never run. */
import * as z from 'zod'
import { type Query, boolean, integer, string } from '../src/index.js'
import { type ApplicationModel } from './blog/application-model.js'
import { Comment, Post, type User } from './blog/index.js'

type Equal<A, B> =
  (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2
    ? true
    : false

function expectType<Expected>() {
  return <Actual>(
    _value: Actual,
    ..._same: Equal<Actual, Expected> extends true ? [] : ['not equal']
  ): void => undefined
}

export async function associations(): Promise<void> {
  const comment = await Comment.create({ body: 'Hi', postId: 1 })
  expectType<number>()(comment.postId)
  expectType<number | null>()(comment.authorId)
  expectType<Post>()(await comment.post)
  expectType<User | null>()(await comment.author)
  expectType<Comment | null>()(await comment.parent)
  expectType<string>()(await comment.postTitle())
  Comment.table.postId.getSQLType()

  const post = await Post.find(1)
  expectType<readonly Comment[]>()(await post.comments)
  expectType<Comment | null>()(await post.bestComment)
  expectType<'draft' | 'published'>()(post.status)

  // @ts-expect-error A required parent is missing.
  await Comment.create({ body: 'Hi' })
  // @ts-expect-error The foreign key holds an ID.
  await Comment.create({ body: 'Hi', postId: '1' })
  // @ts-expect-error A parent is set through its ID.
  await Comment.create({ body: 'Hi', postId: 1, post })
  // @ts-expect-error Nothing loaded the children, so they need await.
  post.comments.map((child) => child)
  // @ts-expect-error Nothing loaded the parent, so it needs await.
  void comment.post.title
}

export async function includes(): Promise<void> {
  const [post] = await Post.published().limit(10).include('comments')

  if (post === undefined) return

  expectType<string[]>()(post.comments.map(({ body }) => body))
  expectType<readonly Comment[]>()(await post.comments)
  const plain: Post = post
  void plain
  // @ts-expect-error Only the comments were included.
  void post.author?.name

  const comment = await Comment.include('post', 'author').find(1)
  expectType<string>()(comment.toJSON().post.title)
  expectType<string>()(comment.toJSON().body)
  expectType<string>()(comment.post.title)
  expectType<string | undefined>()(comment.author?.name)

  const first = await Comment.include('post').include('parent').first()
  expectType<string | undefined>()(first?.post.title)
  expectType<string | undefined>()(first?.parent?.body)

  const name = 'post' as 'author' | 'post'
  const either = await Comment.include(name, 'parent').find(1)
  expectType<string | undefined>()(either.parent?.body)
  // @ts-expect-error The name was either one, so the post may need await.
  void either.post.title

  const names: ('author' | 'post')[] = ['post']
  const some = await Comment.include(...names).find(1)
  // @ts-expect-error The list can leave the post out.
  void some.post.title

  // @ts-expect-error A field is not an association.
  Post.include('title')
  // @ts-expect-error A method is not an association.
  Post.include('save')
}

export function filters(): void {
  const query = Post.where({ publishedAt: { not: null }, views: [1, 2] })
  Post.where({ views: { gte: 1, lt: 5 } }).order('publishedAt', 'desc')
  Post.where({ status: ['draft'], id: 1, createdAt: { gt: new Date() } })
  const again: typeof query = query.limit(1)
  void again

  Post.where({ featured: true, id: { not: [1, 2] } })
  Post.where({ featured: { not: null } })

  // @ts-expect-error A filter needs a value or an operator.
  Post.where({ views: {} })
  // @ts-expect-error True is not greater than false.
  Post.where({ featured: { gt: false } })
  // @ts-expect-error A text is not a number.
  Post.where({ views: '1' })
  // @ts-expect-error The field does not exist.
  Post.where({ missing: 1 })
  // @ts-expect-error A forgotten value would match every record.
  Post.where({ title: undefined })
  // @ts-expect-error A list cannot hold null.
  Post.where({ views: [1, null] })
  // @ts-expect-error A required field is never null.
  Post.where({ title: null })
  // @ts-expect-error The check allows two values.
  Post.where({ status: 'gone' })
  // @ts-expect-error An association is not a field.
  Post.order('comments')
  // @ts-expect-error The direction is asc or desc.
  Post.order('title', 'down')
}

export async function results(): Promise<void> {
  expectType<Post[]>()(await Post.published())
  expectType<Post | null>()(await Post.first())
  expectType<number>()(await Post.count())
  // An async function runs the query that it returns, and its type says so.
  const load = async () => Post.published()
  expectType<Promise<Post[]>>()(load())

  const named: Query<Post> = Post.published()
  expectType<Post[]>()(await named.where({ views: 1 }).order('title'))
  // @ts-expect-error The field does not exist.
  void named.where({ missing: 1 })
  const comments: Query<Comment> = Comment.where({ postId: 1 })
  void comments
  // @ts-expect-error A query for comments does not return posts.
  const wrong: Query<Post> = comments
  void wrong
}

export async function baseClass(): Promise<void> {
  expectType<ApplicationModel[]>()(await Post.newest().where({ id: [1, 2] }))
  // @ts-expect-error A base class does not know this field.
  void Post.newest().where({ views: 1 })
  // @ts-expect-error A base class does not know this field.
  void Post.newest().order('views')

  expectType<Post[]>()(await Post.recent().where({ views: 1 }))
  expectType<Post | null>()(await Post.recent().first())
  const [post] = await Post.recent().include('comments')
  expectType<number | undefined>()(post?.comments.length)
  // @ts-expect-error The field does not exist.
  void Post.recent().where({ missing: 1 })
}

export function fields(): void {
  string().min(1).max(5).check(z.email())
  integer().min(1).check(z.number().multipleOf(5))

  string()
    .check(z.enum(['a', 'b']))
    .default('a')

  // @ts-expect-error A boolean has no limit.
  boolean().max(1)
  // @ts-expect-error The check is for another type.
  string().check(z.number())

  const letter = string().check(z.enum(['a']))
  // @ts-expect-error The default does not pass the check.
  letter.default('b')
}
