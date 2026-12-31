import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('a base class and its subclass can use each other', async () => {
  const response = await exports.default.fetch('https://app.test/')

  expect(await response.json()).toEqual({
    greeting: 'Hello guest, meet Post and User',
    home: 'HomeController',
    invoice: 'Invoice',
  })
})

test('a test uses application classes without an import', () => {
  expect(new Post(1).author()).toBeInstanceOf(User)
  expect(Post.owner).toBe(User)
})

export function types(post: Post): void {
  const id: number = post.id
  const owner: string = post.author().id
  // @ts-expect-error A post has no email.
  void post.email
  // @ts-expect-error No class has this name.
  void Pots
  // @ts-expect-error The controller has no such action.
  routes((r) => r.root(HomeController, 'indx'))
  // @ts-expect-error A base class method is not an action name of its own.
  routes((r) => r.root(HomeController, 'c'))
  void [id, owner]
}
