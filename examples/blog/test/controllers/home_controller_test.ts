import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

test('the home page answers with JSON', async () => {
  const response = await exports.default.fetch('https://blog.test/')

  expect(response.status).toBe(200)
  expect(await response.json()).toEqual({ message: 'Hello from Piston' })
})
