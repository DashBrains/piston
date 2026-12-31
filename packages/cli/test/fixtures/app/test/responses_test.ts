import { type ActionName } from '@pistonjs/core'
import { expect, test, vi } from 'vitest'

class ResponsesController extends ApplicationController {
  data() {
    this.c.header('x-count', '2')
    this.c.header('set-cookie', 'a=1', { append: true })
    this.c.header('set-cookie', 'b=2', { append: true })
    this.c.status(201)

    return { path: this.c.req.path }
  }

  customType() {
    this.c.header('content-type', 'application/problem+json')

    return { title: 'Not allowed' }
  }

  async later() {
    await Promise.resolve()

    return ['done']
  }

  response() {
    return new Response('plain', { status: 418 })
  }

  nothing(): void {
    this.c.header('x-count', '0')
  }

  nothingWithStatus(): void {
    this.c.status(202)
  }

  empty() {
    return null
  }
}

async function answer(
  action: ActionName<ResponsesController>,
): Promise<Response> {
  return routes((r) => r.root(ResponsesController, action)).request('/')
}

test('data becomes JSON with the status, headers and cookies of the action', async () => {
  const response = await answer('data')

  expect(response.status).toBe(201)
  expect(response.headers.get('content-type')).toBe('application/json')
  expect(response.headers.get('x-count')).toBe('2')
  expect(response.headers.getSetCookie()).toEqual(['a=1', 'b=2'])
  expect(await response.json()).toEqual({ path: '/' })
})

test('an action can choose the content type of its JSON', async () => {
  const response = await answer('customType')

  expect(response.headers.get('content-type')).toBe('application/problem+json')
  expect(await response.json()).toEqual({ title: 'Not allowed' })
})

test('an action can be asynchronous', async () => {
  expect(await (await answer('later')).json()).toEqual(['done'])
})

test('a response from the action is sent as it is', async () => {
  const response = await answer('response')

  expect(response.status).toBe(418)
  expect(await response.text()).toBe('plain')
})

test('an action that returns nothing answers 204 and keeps its headers', async () => {
  const response = await answer('nothing')

  expect(response.status).toBe(204)
  expect(response.headers.get('x-count')).toBe('0')
  expect(await response.text()).toBe('')
})

test('an action that returns nothing keeps the status it sets', async () => {
  expect((await answer('nothingWithStatus')).status).toBe(202)
})

test('null is data', async () => {
  const response = await answer('empty')

  expect(response.status).toBe(200)
  expect(await response.json()).toBeNull()
})

test('an action that does not exist is named in the error', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const response = await answer('indx' as 'data')

  expect(response.status).toBe(500)

  expect(log).toHaveBeenCalledWith(
    expect.objectContaining({
      message:
        'ResponsesController has no action named indx. Check config/routes.ts.',
    }),
  )

  log.mockRestore()
})
