import { expect, expectTypeOf, it } from 'vitest'
import { type BucketName, bucket } from '../src/index.js'

const namedBucket = bucket as (name?: string) => R2Bucket

it('returns the default R2 bucket of the Worker', async () => {
  expectTypeOf<BucketName>().toEqualTypeOf<never>()
  expectTypeOf(bucket()).toEqualTypeOf<R2Bucket>()

  await bucket().put('exports/june.csv', 'id,total')

  const file = await bucket().get('exports/june.csv')

  expect(await file?.text()).toBe('id,total')
})

it('returns a declared R2 bucket by binding name and keeps buckets separate', async () => {
  await bucket().put('same.txt', 'from default')
  await namedBucket('BACKUPS').put('same.txt', 'from backups')

  expect(await (await bucket().get('same.txt'))?.text()).toBe('from default')

  expect(await (await namedBucket('BACKUPS').get('same.txt'))?.text()).toBe(
    'from backups',
  )

  expect(await (await namedBucket('BUCKET').get('same.txt'))?.text()).toBe(
    'from default',
  )
})

it('fails at run time for unknown, empty or non-R2 binding names', () => {
  expect(() => namedBucket('UNKNOWN')).toThrow(
    'This Worker has no R2 bucket named UNKNOWN. Add UNKNOWN: bindings.r2() to env in cloudflare.config.ts.',
  )

  expect(() => namedBucket('my-bucket')).toThrow(
    'This Worker has no R2 bucket named my-bucket. Add "my-bucket": bindings.r2() to env in cloudflare.config.ts.',
  )

  expect(() => namedBucket('toString')).toThrow(
    'This Worker has no R2 bucket named toString. Add toString: bindings.r2() to env in cloudflare.config.ts.',
  )

  expect(() => namedBucket('')).toThrow(
    'A bucket name cannot be empty. Add NAME: bindings.r2() to env in cloudflare.config.ts.',
  )

  expect(() => namedBucket('CACHE')).toThrow(
    'The Worker binding CACHE is not an R2 bucket. Declare it as CACHE: bindings.r2() in cloudflare.config.ts, or use another name.',
  )

  expect(() => namedBucket('DB')).toThrow(
    'The Worker binding DB is not an R2 bucket. Declare it as DB: bindings.r2() in cloudflare.config.ts, or use another name.',
  )

  expect(() => namedBucket('LABEL')).toThrow(
    'The Worker binding LABEL is not an R2 bucket. Declare it as LABEL: bindings.r2() in cloudflare.config.ts, or use another name.',
  )
})

it('rejects any bucket name at compile time without declared buckets', () => {
  function checkTypes(): void {
    // @ts-expect-error No R2 buckets are declared without cloudflare.config.ts.
    bucket('BACKUPS')
    // @ts-expect-error BUCKET is the default bucket, not a declared argument here.
    bucket('BUCKET')
  }

  void checkTypes
})
