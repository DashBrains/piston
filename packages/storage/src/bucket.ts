import { env } from 'cloudflare:workers'

/**
 * Augmented by Piston's generated types with the names of R2 buckets declared
 * in `cloudflare.config.ts`.
 */
export interface DeclaredBuckets {
  readonly __piston?: never
}

/** Binding names of R2 buckets declared in `cloudflare.config.ts`. */
export type BucketName = DeclaredBuckets extends {
  readonly names: infer Name extends string
}
  ? Name
  : never

const defaultBucketName = 'BUCKET'
const identifierPattern = /^[A-Za-z_$][A-Za-z0-9_$]*$/

/** Returns the default R2 bucket, or the declared R2 bucket with that binding name. */
export function bucket(
  ...args: [BucketName] extends [never] ? [] : [name?: BucketName]
): R2Bucket

export function bucket(name?: string): R2Bucket {
  if (name === undefined) {
    const candidate = readBinding(defaultBucketName)

    if (!isR2Bucket(candidate)) {
      throw new Error(
        `This Worker has no R2 bucket named ${defaultBucketName}. Add piston() to vite.config.ts, or pistonTest() to vitest.config.ts.`,
      )
    }

    return candidate
  }

  if (name.trim() === '') {
    throw new Error(
      'A bucket name cannot be empty. Add NAME: bindings.r2() to env in cloudflare.config.ts.',
    )
  }

  const candidate = readBinding(name)

  if (isR2Bucket(candidate)) return candidate

  const entry = `${formatKey(name)}: bindings.r2()`

  if (candidate === undefined) {
    throw new Error(
      `This Worker has no R2 bucket named ${name}. Add ${entry} to env in cloudflare.config.ts.`,
    )
  }

  throw new Error(
    `The Worker binding ${name} is not an R2 bucket. Declare it as ${entry} in cloudflare.config.ts, or use another name.`,
  )
}

function readBinding(name: string): unknown {
  return Object.hasOwn(env, name) ? Reflect.get(env, name) : undefined
}

function formatKey(name: string): string {
  return identifierPattern.test(name) ? name : JSON.stringify(name)
}

function isR2Bucket(value: unknown): value is R2Bucket {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof Reflect.get(value, 'head') === 'function' &&
    typeof Reflect.get(value, 'get') === 'function' &&
    typeof Reflect.get(value, 'put') === 'function' &&
    typeof Reflect.get(value, 'delete') === 'function' &&
    typeof Reflect.get(value, 'list') === 'function' &&
    typeof Reflect.get(value, 'createMultipartUpload') === 'function'
  )
}
