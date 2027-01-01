import { expect, test } from 'vitest'
import {
  acceptedTypes,
  detectType,
  inlineTypes,
} from '../../storage/src/files/media-types.js'
import {
  sampleFile,
  sampleSignatureTypes,
} from '../dist/testing/sample-file.js'

const signatureTypes = acceptedTypes([...inlineTypes])

test('sampleFile and storage recognize the same types and aliases with signatures', () => {
  expect([...sampleSignatureTypes].sort()).toEqual(signatureTypes.toSorted())
})

test.each(signatureTypes)('sampleFile supplies bytes for %s', async (type) => {
  const sample = sampleFile(type as `${string}/${string}`)
  expect(sample.type).toBe(type)
  expect(await detectType(sample)).toEqual({ type })
})

test.each(['photo.png', 'pdf', ''] as const)(
  'sampleFile rejects %j as a MIME type',
  (type) => {
    // @ts-expect-error Check the runtime error for JavaScript callers as well.
    const makeSample = () => sampleFile(type)
    expect(makeSample).toThrow(TypeError)
    expect(makeSample).toThrow("sampleFile('image/png')")
  },
)

test('sampleFile rejects an empty name', () => {
  expect(() => sampleFile('image/png', '')).toThrow(TypeError)
})
