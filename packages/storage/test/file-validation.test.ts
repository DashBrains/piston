import { Model } from '@pistonjs/database'
import { expect, it, vi } from 'vitest'
import { file } from '../src/fields/index.js'
import { detectType } from '../src/fields/media-types.js'
import { Invoice, pdf } from './file-fixture.js'

const toBytes = (...bytes: number[]): Uint8Array<ArrayBuffer> =>
  new Uint8Array(bytes)

it.each([
  ['image/png', toBytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)],
  ['image/jpeg', toBytes(0xff, 0xd8, 0xff)],
  ['image/gif', 'GIF89a'],
  ['image/webp', 'RIFF0000WEBP'],
  ['image/avif', '\0\0\0\x18ftypmif1\0\0\0\0avifmif1'],
  ['application/pdf', '%PDF-'],
  ['audio/mp4', '\0\0\0\x18ftypM4A \0\0\0\0'],
  ['video/quicktime', '\0\0\0\x18ftypqt  \0\0\0\0'],
  ['video/webm', toBytes(0x1a, 0x45, 0xdf, 0xa3)],
  ['application/ogg', 'OggS'],
  ['audio/wav', 'RIFF0000WAVE'],
  ['audio/flac', 'fLaC'],
])(
  'detects %s from the signature despite a different claim',
  async (type, data) => {
    const upload = new File([data], 'file', { type: 'image/png' })

    expect(await detectType(upload)).toEqual({ type })
  },
)

it.each([
  ['image/jpg', toBytes(0xff, 0xd8, 0xff)],
  ['audio/x-wav', 'RIFF0000WAVE'],
  ['audio/webm', toBytes(0x1a, 0x45, 0xdf, 0xa3)],
  ['video/x-matroska', toBytes(0x1a, 0x45, 0xdf, 0xa3)],
  ['video/ogg', 'OggS'],
  ['audio/x-m4a', '\0\0\0\x18ftypisom'],
])('keeps the compatible MIME alias %s', async (type, data) => {
  const upload = new File([data], 'file', {
    type: `${type.toUpperCase()}; parameter=1`,
  })

  expect(await detectType(upload)).toEqual({ type })
})

it.each([
  ['image/bmp', 'BM'],
  ['image/x-icon', toBytes(0, 0, 1, 0)],
  ['video/mp4', '\0\0\0\x18ftypmp42'],
  ['audio/mpeg', toBytes(0xff, 0xfb, 0x90, 0x00)],
  ['audio/aac', toBytes(0xff, 0xf1, 0x50, 0x80, 0, 0, 0)],
])('confirms a claim of %s with a short signature', async (type, data) => {
  expect(await detectType(new File([data], 'file', { type }))).toEqual({ type })

  expect(
    await detectType(new File(['other'], 'file', { type })),
  ).toHaveProperty('error')
})

it.each([
  ['image/heic', '\0\0\0\x18ftypheic\0\0\0\0mif1heic'],
  ['text/csv', 'BMW,42'],
  ['text/plain', toBytes(0xff, 0xfe, 0x69, 0x00)],
])('keeps %s when a short signature also matches it', async (type, data) => {
  expect(await detectType(new File([data], 'file', { type }))).toEqual({ type })
})

it('reads a bounded prefix and retains unrecognized or empty claimed types', async () => {
  const plain = new File(['info'], 'file', {
    type: 'TEXT/PLAIN; charset=utf-8',
  })

  const slice = vi.spyOn(plain, 'slice')
  const whole = vi.spyOn(plain, 'arrayBuffer')

  expect(await detectType(plain)).toEqual({ type: 'text/plain' })
  expect(slice).toHaveBeenCalledWith(0, 64)
  expect(whole).not.toHaveBeenCalled()

  expect(await detectType(new File(['unknown'], 'file'))).toEqual({
    type: 'application/octet-stream',
  })

  expect(
    await detectType(new File(['<svg />'], 'file', { type: 'image/svg+xml' })),
  ).toEqual({ type: 'image/svg+xml' })

  expect(
    await detectType(new File(['<html>'], 'file', { type: 'text/html' })),
  ).toEqual({ type: 'text/html' })
})

it('uses a native file schema for permit and does not accept key objects', async () => {
  const permit = Invoice['~input'](['pdf'])
  const upload = pdf('content', 'file', 'text/plain')

  expect(file().toZod().def.type).toBe('file')
  expect((await permit.parseAsync({ pdf: upload })).pdf).toBe(upload)
  const rejected = await permit.safeParseAsync({ pdf: { key: 'files/other' } })

  expect(rejected.error?.issues[0]).toMatchObject({
    path: ['pdf'],
    message: 'Must be a file',
  })

  expect((await permit.safeParseAsync({})).error?.issues[0]).toMatchObject({
    path: ['pdf'],
    message: 'Required',
  })
})

it('reports bad content, detected MIME failures and size limits on the field', async () => {
  const permit = Invoice['~input'](['pdf'])
  const invalid = new File(['wrong'], 'file.pdf', { type: 'application/pdf' })

  const wrong = new File([toBytes(0xff, 0xd8, 0xff)], 'file.pdf', {
    type: 'application/pdf',
  })

  const oversized = pdf('x'.repeat(1024))

  expect(
    (await permit.safeParseAsync({ pdf: invalid })).error?.issues[0],
  ).toMatchObject({
    path: ['pdf'],
    message: 'Is not a valid PDF file',
  })

  expect(
    (await permit.safeParseAsync({ pdf: wrong })).error?.issues[0],
  ).toMatchObject({
    path: ['pdf'],
    code: 'invalid_value',
    values: ['application/pdf'],
    message: 'Invalid input: expected "application/pdf"',
  })

  expect(
    (await permit.safeParseAsync({ pdf: oversized })).error?.issues[0],
  ).toMatchObject({
    path: ['pdf'],
    code: 'too_big',
    maximum: 1024,
    message: 'Too big: expected file to have <=1024 bytes',
  })
})

it.each([
  ['image/jpeg', 'image/jpg', toBytes(0xff, 0xd8, 0xff)],
  ['image/jpg', 'image/jpeg', toBytes(0xff, 0xd8, 0xff)],
  ['audio/mp4', 'audio/x-m4a', '\0\0\0\x18ftypM4A \0\0\0\0'],
  ['audio/x-m4a', 'audio/mp4', '\0\0\0\x18ftypM4A \0\0\0\0'],
])('accepts %s and its alias %s', async (allowed, claimed, data) => {
  const schema = file().mime([allowed]).toZod()
  const upload = new File([data], 'file', { type: claimed })

  expect(await schema.safeParseAsync(upload)).toMatchObject({ success: true })

  expect(schema._zod.bag.mime).toEqual(
    expect.arrayContaining([allowed, claimed]),
  )
})

it.each([
  ['video/mp4', 'audio/mp4', '\0\0\0\x18ftypisom'],
  ['video/webm', 'audio/webm', toBytes(0x1a, 0x45, 0xdf, 0xa3)],
  ['video/webm', 'video/x-matroska', toBytes(0x1a, 0x45, 0xdf, 0xa3)],
])('distinguishes %s from %s', async (allowed, claimed, data) => {
  const schema = file().mime([allowed]).toZod()
  const upload = new File([data], 'file', { type: claimed })

  expect(await schema.safeParseAsync(upload)).toMatchObject({ success: false })
})

it.each([
  ['image/avif', '\0\0\0\x18ftypmif1\0\0\0\0avifmif1'],
  ['video/quicktime', '\0\0\0\x18ftypqt  \0\0\0\0'],
  ['audio/mp4', '\0\0\0\x18ftypM4A \0\0\0\0'],
])('detects %s when a file claims generic MP4', async (type, data) => {
  const upload = new File([data], 'file', { type: 'video/mp4' })

  expect(await detectType(upload)).toEqual({ type })

  expect(
    await file().mime(['video/mp4']).toZod().safeParseAsync(upload),
  ).toMatchObject({ success: false })
})

it.each([
  ['video/x-m4v', '\0\0\0\x18ftypM4V \0\0\0\0M4A qt  '],
  ['video/mp4', '\0\0\0\x18ftypmp42\0\0\0\0M4A qt  '],
  ['image/heic', '\0\0\0\x18ftypheic\0\0\0\0M4A qt  '],
])('keeps %s with compatible M4A and QuickTime brands', async (type, data) => {
  expect(await detectType(new File([data], 'file', { type }))).toEqual({ type })
})

it('rejects an empty MIME list', () => {
  expect(() => file().mime([])).toThrow(
    new TypeError('Name at least one MIME type.'),
  )
})

it('interprets mb as 1024 squared, provides a 5mb default and sets an inclusive limit', async () => {
  class Upload extends Model.fields({ file: file() }) {}
  const max = 5 * 1024 * 1024

  const sized = (size: number): File =>
    new File([new Uint8Array(size)], 'upload')

  expect(
    (await Upload['~input']().safeParseAsync({ file: sized(max + 1) })).error
      ?.issues[0],
  ).toMatchObject({ maximum: max })

  expect(
    await file()
      .max('1mb')
      .toZod()
      .safeParseAsync(sized(1024 * 1024)),
  ).toMatchObject({ success: true })

  expect(await file().max(6).toZod().safeParseAsync(sized(7))).toMatchObject({
    success: false,
  })

  expect(await file().max(6).toZod().safeParseAsync(sized(6))).toMatchObject({
    success: true,
  })
})
