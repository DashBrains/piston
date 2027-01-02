import { type ActionName, Controller, Policy, routes } from '@pistonjs/core'

interface User {
  readonly id: number
}

interface Post {
  readonly authorId: number
}

interface Comment {
  readonly postId: number
}

class PostPolicy extends Policy<User> {
  create(): boolean {
    return true
  }

  async update(post: Post, title: string): Promise<boolean> {
    return post.authorId === this.user.id && title.length > 0
  }

  describe(): string {
    return 'Post'
  }
}

class PublicPolicy extends Policy<User | null> {
  update(post: Post): boolean {
    return this.user?.id === post.authorId
  }
}

class PostsController extends Controller {
  declare readonly user: User

  index(): void {}
}

class VisitorsController extends Controller {
  declare readonly user: User | null
}

export async function policyCalls(
  controller: PostsController,
  plain: Controller,
  visitor: VisitorsController,
  post: Post,
  comment: Comment,
  rule: 'create' | 'update',
): Promise<boolean> {
  await controller.authorize(PostPolicy, 'create')
  await controller.authorize(PostPolicy, 'update', post, 'Updated')
  await controller.allows(PostPolicy, 'update', post, 'Updated')
  await controller.authorize(PublicPolicy, 'update', post)
  await visitor.authorize(PublicPolicy, 'update', post)

  // @ts-expect-error The policy has no destroy rule.
  await controller.authorize(PostPolicy, 'destroy', post)
  // @ts-expect-error Update requires a record.
  await controller.authorize(PostPolicy, 'update')
  // @ts-expect-error A comment is not a post.
  await controller.authorize(PostPolicy, 'update', comment, 'Updated')
  // @ts-expect-error Create takes no arguments.
  await controller.authorize(PostPolicy, 'create', post)
  // @ts-expect-error Describe returns a string.
  await controller.allows(PostPolicy, 'describe')
  // @ts-expect-error The rule name must match its arguments.
  await controller.allows(PostPolicy, rule, post, 'Updated')
  // @ts-expect-error The base controller has no user.
  await plain.authorize(PostPolicy, 'create')
  // @ts-expect-error PostPolicy requires a signed-in user.
  await visitor.allows(PostPolicy, 'create')

  return controller.allows(PostPolicy, 'create')
}

export function routeAction(action: ActionName<PostsController>): void {
  routes((r) => {
    r.get('/', PostsController, action)
    // @ts-expect-error Authorize is a controller helper.
    r.get('/authorize', PostsController, 'authorize')
    // @ts-expect-error Allows is a controller helper.
    r.get('/allows', PostsController, 'allows')
  })
}
