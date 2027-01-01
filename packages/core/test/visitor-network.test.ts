import { Hono } from 'hono'
import { expect, test } from 'vitest'
import { Controller } from '../src/controllers/index.js'

const app = new Hono<{ Bindings: Cloudflare.Env }>()
app.get('/', (c) => c.text(new Controller(c).visitorNetwork))

test.each([
  ['192.0.2.1', '192.0.2.1'],
  ['2001:db8:1:2:3:4:5:6', '2001:db8:1:2::/64'],
  ['2001:db8:1:2::9', '2001:db8:1:2::/64'],
  ['2001:db8::1', '2001:db8:0:0::/64'],
  ['2001:db8::3:4:5:6:7', '2001:db8:0:3::/64'],
])('the visitor at %s is counted as %s', async (address, network) => {
  const response = await app.request('/', {
    headers: { 'cf-connecting-ip': address },
  })

  expect(await response.text()).toBe(network)
})

test('a request that did not pass through Cloudflare counts as local', async () => {
  expect(await (await app.request('/')).text()).toBe('local')
})
