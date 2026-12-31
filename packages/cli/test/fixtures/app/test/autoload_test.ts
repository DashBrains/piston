import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('a base class and its subclass can use each other', async () => {
  const response = await exports.default.fetch('https://app.test/')

  expect(await response.json()).toEqual({
    greeting: 'Hello guest, meet Post and User',
    home: 'HomeController',
    invoice: 'invoice',
    receipt: 'local',
  })
})

test('a test uses application classes without an import', () => {
  expect(new Post(1).author()).toBeInstanceOf(User)
  expect(Post.owner).toBe(User)
})

test('an explicit import works where a name alone would load too late', () => {
  expect(Account.owners).toEqual(['guest', 'admin'])
})

class OptionalController extends ApplicationController {
  cache?: string

  index(): void {}
}

export function types(post: Post): void {
  const id: number = post.id
  const owner: string = post.author().id
  // @ts-expect-error A post has no email.
  void post.email
  // @ts-expect-error No class has this name.
  void Pots
  // @ts-expect-error The controller has no such action.
  routes((r) => r.root(HomeController, 'indx'))
  // @ts-expect-error A field is not an action.
  routes((r) => r.root(HomeController, 'greeting'))
  // @ts-expect-error An optional field does not make the action optional.
  routes((r) => r.root(OptionalController, undefined))
  // The application's class, not Cloudflare's type with that name.
  const body: string = new Comment(1).body
  void [id, owner, body]
}
