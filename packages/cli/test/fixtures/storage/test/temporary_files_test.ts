import { signValue } from '@pistonjs/core/signing'
import { env, exports } from 'cloudflare:workers'
import { expect, test, vi } from 'vitest'

function fileRequest(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(new Request(`https://app.test${path}`, init))
}

test('temporary links stream private files with their saved metadata and private caching', async () => {
  const pdf = sampleFile('application/pdf', 'résumé.pdf')
  const invoice = await Invoice.create({ number: '7', pdf })
  const url = await invoice.pdf.temporaryUrl({ expiresIn: '15 minutes' })

  expect(url).toMatch(/^\/media\/temporary\/[\w-]+\.[\w-]+$/)

  expect(invoice.toJSON().pdf).toStrictEqual({
    name: pdf.name,
    type: pdf.type,
    size: pdf.size,
  })

  const prepare = vi.spyOn(env.DB, 'prepare')

  try {
    const full = await fileRequest(url)
    expect(full.status).toBe(200)
    expect(full.headers.get('cache-control')).toBe('private, no-cache')
    expect(full.headers.get('content-type')).toBe('application/pdf')

    expect(full.headers.get('content-disposition')).toBe(
      'inline; filename="r_sum_.pdf"; filename*=UTF-8\'\'r%C3%A9sum%C3%A9.pdf',
    )

    expect(await full.arrayBuffer()).toEqual(await pdf.arrayBuffer())

    const head = await fileRequest(url, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('cache-control')).toBe('private, no-cache')
    expect(head.headers.get('content-length')).toBe(String(pdf.size))
    expect(head.body).toBeNull()

    const partial = await fileRequest(url, { headers: { range: 'bytes=0-3' } })
    expect(partial.status).toBe(206)
    expect(partial.headers.get('cache-control')).toBe('private, no-cache')
    expect(partial.headers.get('content-range')).toBe(`bytes 0-3/${pdf.size}`)
    expect(new TextDecoder().decode(await partial.arrayBuffer())).toBe('%PDF')

    const cached = await fileRequest(url, {
      headers: { 'if-none-match': head.headers.get('etag') ?? '' },
    })

    expect(cached.status).toBe(304)
    expect(cached.headers.get('cache-control')).toBe('private, no-cache')
    expect(cached.body).toBeNull()
    expect(prepare).not.toHaveBeenCalled()
  } finally {
    prepare.mockRestore()
  }

  await invoice.destroy()

  const deleted = await fileRequest(url, {
    headers: { accept: 'application/json' },
  })

  expect(deleted.status).toBe(404)
  expect(deleted.headers.get('content-type')).toMatch(/application\/json/)
  await deleted.body?.cancel()
})

test('invalid temporary links and methods do not read R2 or D1', async () => {
  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
  })

  const url = await invoice.pdf.temporaryUrl({ expiresIn: '15 minutes' })
  const expired = await invoice.pdf.temporaryUrl({ expiresIn: '0 seconds' })

  const wrongPurpose = await signValue(env, {
    purpose: 'cookie',
    value: invoice.pdf.key ?? '',
  })

  const changed = url.replace(
    /\/temporary\/(.)/,
    (_, first: string) => `/temporary/${first === 'a' ? 'b' : 'a'}`,
  )

  const prepare = vi.spyOn(env.DB, 'prepare')
  const get = vi.spyOn(bucket(), 'get')
  const head = vi.spyOn(bucket(), 'head')

  try {
    for (const path of [
      '/media/temporary/no-token',
      changed,
      expired,
      `/media/temporary/${wrongPurpose}`,
      `${url}/extra`,
    ]) {
      const response = await fileRequest(path, {
        headers: { accept: 'application/json' },
      })

      expect(response.status, path).toBe(404)
      expect(response.headers.get('content-type')).toMatch(/application\/json/)
      await response.body?.cancel()
    }

    const post = await fileRequest(url, { method: 'POST' })
    expect(post.status).toBe(404)
    await post.body?.cancel()
    expect(prepare).not.toHaveBeenCalled()
    expect(get).not.toHaveBeenCalled()
    expect(head).not.toHaveBeenCalled()
  } finally {
    prepare.mockRestore()
    get.mockRestore()
    head.mockRestore()
  }
})

test('public files also have temporary links and keep their public JSON URL', async () => {
  const note = sampleFile()

  const invoice = await Invoice.create({
    number: '7',
    pdf: sampleFile('application/pdf'),
    note,
  })

  if (invoice.note === null) throw new Error('The invoice has no note.')

  const url = await invoice.note.temporaryUrl({ expiresIn: '15 minutes' })
  const response = await fileRequest(url)
  expect(response.status).toBe(200)
  expect(response.headers.get('cache-control')).toBe('private, no-cache')
  expect(await response.arrayBuffer()).toEqual(await note.arrayBuffer())

  expect(invoice.toJSON().note).toStrictEqual({
    name: note.name,
    type: note.type,
    size: note.size,
    url: invoice.note.url(),
  })
})

test('temporary links require a saved file and a valid duration', async () => {
  const invoice = new Invoice({
    number: '7',
    pdf: sampleFile('application/pdf'),
  })

  await expect(
    invoice.pdf.temporaryUrl({ expiresIn: '15 minutes' }),
  ).rejects.toThrow('Save the file before calling temporaryUrl().')

  await invoice.save()

  await expect(
    invoice.pdf.temporaryUrl({
      // @ts-expect-error A runtime caller can still give an invalid duration.
      expiresIn: '15min',
    }),
  ).rejects.toThrow(
    'temporaryUrl() expiresIn must be a whole number of seconds, minutes, hours or days.',
  )

  await expect(
    invoice.pdf.temporaryUrl({ expiresIn: '1000000000000 days' }),
  ).rejects.toThrow(
    'temporaryUrl() expiresIn is too long. Use a shorter duration.',
  )
})

test('the outer Worker serves a private file linked by a Durable Object', async () => {
  const gallery = await Gallery.create({ name: 'north' })
  const image = sampleFile('image/png')
  await request.post('/galleries/north/photos', { image })
  const url = await gallery.temporaryImageURL(1)

  expect(url).toMatch(/^\/media\/temporary\//)
  const response = await fileRequest(url)
  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe('image/png')
  expect(response.headers.get('cache-control')).toBe('private, no-cache')
  expect(await response.arrayBuffer()).toEqual(await image.arrayBuffer())
})
