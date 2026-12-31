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

test('settings load the class they need before a class reads them', () => {
  expect(Account.currency).toBe('CAD')
})

test('a local variable keeps its own value', () => {
  expect(ApplicationModel.label).toBe('nobody')
})

class OptionalController extends ApplicationController {
  cache?: string

  index(): void {}
}

export function types(post: Post, sql: SqlStorage): void {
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
  // Cloudflare's property keeps its name beside the application's Cursor.
  void sql.Cursor
  // The application's class, not Cloudflare's type with that name.
  const body: string = new Comment(1).body
  const position: number = new Cursor().position
  void [id, owner, body, position]
}

test('does not autoload job helpers without the jobs package', () => {
  // @ts-expect-error The job assertion is only generated for apps with jobs.
  expect(typeof assertEnqueued).toBe('undefined')
  // @ts-expect-error The negative job assertion is only generated for apps with jobs.
  expect(typeof assertNotEnqueued).toBe('undefined')
  // @ts-expect-error The queue runner is only generated for apps with jobs.
  expect(typeof runJobs).toBe('undefined')
})
