import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

function send(path: string, body?: FormData): Promise<Response> {
  return exports.default.fetch(`https://app.test${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { accept: 'text/html' },
    body,
  })
}

test('a new form asks only for what the rules need', async () => {
  const page = await (await send('/profiles/new')).text()

  expect(page).toContain('name="name" required=""')
  expect(page).toContain('name="motto" type="text"')
  expect(page).toContain('name="alias" type="text"')
  expect(page).toContain('name="nickname" type="text"')
  expect(page).toContain('name="newsletter" required=""')
  expect(page).toContain('<option value="" selected="">Choose</option>')
  expect(page).toContain('<option value="news" selected="">News</option>')
})

test('a cleared list stays cleared, and a missing file is required', async () => {
  const body = new FormData()
  body.set('name', 'x')
  // Browsers send a file without a name when the visitor chose none.
  body.set('photo', new File([], ''))

  const response = await send('/profiles', body)
  const page = await response.text()

  expect(response.status).toBe(422)
  expect(page).toContain('<option value="news">News</option>')
  expect(page).toContain('<p id="profile_form_photo_error">Required</p>')
})

test('a page that answers 200 without the form does not hide the error', async () => {
  const body = new FormData()
  body.set('name', 'x')

  const response = await send('/profiles?case=plain', body)

  expect(response.status).toBe(422)
  expect(await response.text()).toContain('Some fields are not valid.')
})
