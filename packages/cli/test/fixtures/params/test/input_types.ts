import { type Params } from '@pistonjs/core'
import { expectTypeOf } from 'vitest'
import * as z from 'zod'

/** Never runs. TypeScript checks it with the rest of the application. */
export async function types(params: Params, post: Post): Promise<void> {
  expectTypeOf(params.id).toEqualTypeOf<string>()
  void Post.find(params.id)

  const search = z.object({
    page: z.int().default(1),
    from: z.date().optional(),
    size: z.string().transform((text) => text.length),
  })

  expectTypeOf(await params.parse(search)).toEqualTypeOf<{
    page: number
    from?: Date | undefined
    size: number
  }>()

  // @ts-expect-error A schema describes an object.
  void params.parse(z.string())

  const created = await params.permit(Post, 'title', 'body', 'status', 'views')
  expectTypeOf(created.title).toEqualTypeOf<string>()
  expectTypeOf(created.body).toEqualTypeOf<string | null | undefined>()

  expectTypeOf(created.status).toEqualTypeOf<
    'draft' | 'published' | undefined
  >()

  // @ts-expect-error The action did not list the email.
  void created.email
  // @ts-expect-error A new post requires an email and an author.
  void Post.create(created)
  void Post.create({ ...created, email: 'ada@example.com', authorId: 1 })

  void Post.create(await params.permit(Post, 'title', 'email', 'authorId'))

  const changed = await params.permit(post, 'title', 'editorId')
  expectTypeOf(changed.title).toEqualTypeOf<string | undefined>()
  expectTypeOf(changed.editorId).toEqualTypeOf<number | null | undefined>()
  void post.update(changed)
  void post.update(created)
  // @ts-expect-error A change can leave out the title, and a new post cannot.
  void Post.create({ ...changed, email: 'ada@example.com', authorId: 1 })

  // @ts-expect-error A post has no summary.
  void params.permit(Post, 'title', 'summary')
  // @ts-expect-error A post has no summary.
  void params.permit(post, 'summary')
  // @ts-expect-error The parent is not a field, but authorId is.
  void params.permit(Post, 'author')

  // @ts-expect-error Piston sets the ID.
  void params.permit(Post, 'id')
  // @ts-expect-error Piston sets the ID.
  void params.permit(post, 'id')
  // @ts-expect-error Piston sets the time.
  void params.permit(Post, 'createdAt')
  // @ts-expect-error Piston sets the time.
  void params.permit(post, 'createdAt')
  // @ts-expect-error Piston sets the time.
  void params.permit(Post, 'updatedAt')
  // @ts-expect-error Piston sets the time.
  void params.permit(post, 'updatedAt')
  // @ts-expect-error Without a name, nothing would be permitted.
  void params.permit(Post)
  // @ts-expect-error A date is not a model.
  void params.permit(Date, 'getTime')

  const raw = await params.raw()
  const values: Record<string, unknown> = raw
  expectTypeOf(raw.title).toEqualTypeOf<unknown>()
  // @ts-expect-error Nothing checked the input.
  void Post.where(raw)
  // @ts-expect-error A copy is not checked either.
  void Post.where({ ...raw })
  // @ts-expect-error Nothing checked the title.
  void Post.where({ title: raw.title })
  // @ts-expect-error Nothing checked the input.
  void Post.create(raw)
  // @ts-expect-error Nothing checked the input.
  void post.update(raw)
  void values
}
