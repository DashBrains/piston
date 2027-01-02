import { HTTPException } from 'hono/http-exception'
import { expect, expectTypeOf, test, vi } from 'vitest'
import { type Before as ExportedBefore } from '@pistonjs/core'

function append(controller: Controller, mark: string): void {
  const key = 'x-order'
  const previous = controller.c.res.headers.get(key)
  controller.c.header(key, previous ? `${previous},${mark}` : mark)
}

const base = (c: Controller): void => append(c, 'base')
const audit = (c: Controller): void => append(c, 'audit')
const own = (c: Controller): void => append(c, 'own')

class BaseController extends Controller {
  static before: Before = [[base], [audit]]
}

class MiddleController extends BaseController {}

class HooksController extends MiddleController {
  static before: Before<HooksController> = [
    [
      async (controller) => {
        await Promise.resolve()
        append(controller, controller.label)
      },
      { except: ['show'] },
    ],
    [own],
  ]

  static skipBefore: Before<HooksController> = [
    [base, { only: ['show'] }],
    [audit, { except: ['index'] }],
    [own],
  ]

  readonly label = 'leaf'

  index() {
    append(this, 'index')

    return 'index'
  }

  show() {
    append(this, 'show')

    return 'show'
  }
}

test('before hooks run from base to subclass once and skips use function identity', async () => {
  const app = routes((r) => {
    r.root(HooksController, 'index')
    r.get('/show', HooksController, 'show')
  })

  expect((await app.request('/')).headers.get('x-order')).toBe(
    'base,audit,leaf,index',
  )

  expect((await app.request('/show')).headers.get('x-order')).toBe('show')
})

test('a subclass can add a hook again that its base class skips', async () => {
  class OpenController extends BaseController {
    static skipBefore: Before = [[base]]
  }

  class ClosedController extends OpenController {
    static before: Before<ClosedController> = [[base]]

    index() {
      return 'index'
    }
  }

  const app = routes((r) => r.root(ClosedController, 'index'))

  expect((await app.request('/')).headers.get('x-order')).toBe('audit,base')
})

test.each([
  ['response', () => new Response('stopped', { status: 401 }), 401],
  [
    'exception',
    () => {
      throw new HTTPException(403)
    },
    403,
  ],
] as const)(
  'a before hook that returns or throws a %s stops the chain',
  async (_, stop, status) => {
    const later = vi.fn()
    const action = vi.fn()

    class StopsController extends Controller {
      static before: Before<StopsController> = [[stop], [later]]

      index(): void {
        action()
      }
    }

    const response = await routes((r) =>
      r.root(StopsController, 'index'),
    ).request('/')

    expect(response.status).toBe(status)
    expect(later).not.toHaveBeenCalled()
    expect(action).not.toHaveBeenCalled()
  },
)

export function types(): void {
  expectTypeOf<Before<HooksController>>().toEqualTypeOf<
    ExportedBefore<HooksController>
  >()

  const invalid: Before<HooksController> = [
    // @ts-expect-error The controller has no action called missing.
    [base, { only: ['missing'] }],
    // @ts-expect-error Filters accept only or except, not both.
    [base, { only: ['index'], except: ['show'] }],
  ]

  class BadSkipController extends HooksController {
    static skipBefore: Before<HooksController> = [
      // @ts-expect-error The controller has no action called missing.
      [base, { except: ['missing'] }],
    ]
  }
  // @ts-expect-error Only a defined action can be reversed.
  void pathTo(PostsController, 'missing')
  // @ts-expect-error A field is not an action.
  void pathTo(HooksController, 'label')
  // @ts-expect-error A value must be a number or a string.
  void pathTo(PostsController, 'show', {})
  // @ts-expect-error Only a defined action can be drawn.
  routes((r) => r.patch('/invalid', HooksController, 'missing'))
  // @ts-expect-error A private method cannot be routed.
  routes((r) => r.get('/find', AdminProductsController, 'findProduct'))
  // @ts-expect-error A private method cannot be the root action.
  routes((r) => r.root(AdminProductsController, 'findProduct'))
  // @ts-expect-error A private method cannot be reversed with pathTo.
  void pathTo(AdminProductsController, 'findProduct', 'acme')

  const privateBefore: Before<AdminProductsController> = [
    // @ts-expect-error A private method is not an action in before hooks.
    [base, { only: ['findProduct'] }],
  ]

  void [invalid, BadSkipController, privateBefore]
}

test('a hook that returns false stops the request with an error', async () => {
  const note = (): void => {}
  let ran = false

  class DeniedController extends Controller {
    static before: Before<DeniedController> = [
      [note],
      // @ts-expect-error TypeScript reports this list, but misses some others.
      [(controller) => controller.denied()],
    ]

    async denied(): Promise<boolean> {
      return false
    }

    index() {
      ran = true

      return 'index'
    }
  }

  const app = routes((r) => {
    r.root(DeniedController, 'index')
  })

  expect((await app.request('/')).status).toBe(500)
  expect(ran).toBe(false)
})
