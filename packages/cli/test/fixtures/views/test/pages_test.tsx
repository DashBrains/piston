import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('an async page inherits its layout, moves metadata into its head and escapes record text', async () => {
  const response = await exports.default.fetch('https://example.test/')
  const page = await response.text()

  expect(response.status).toBe(202)
  expect(response.headers.get('content-type')).toBe('text/html; charset=UTF-8')

  expect(page).toBe(
    '<!DOCTYPE html><html lang="en"><head><meta charSet="utf-8"/><title>Posts</title>' +
      '<meta name="description" content="The posts"/></head><body><main>' +
      '<p>&lt;script&gt;alert(1)&lt;/script&gt;</p></main></body></html>',
  )
})

class BareController extends Controller {
  index(): Promise<Response> {
    return this.render(Plain)
  }
}

class UnwrappedController extends ApplicationController {
  static layout = null

  index(): Promise<Response> {
    return this.render(Plain)
  }
}

test.each([BareController, UnwrappedController])(
  '$name renders without a layout',
  async (controller) => {
    const app = routes((r) => r.root(controller, 'index'))
    const response = await app.request('/')

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('<!DOCTYPE html><p>Plain page</p>')
  },
)
