import { type Context, type Next } from 'hono'

export class ThrownValue extends Error {
  constructor(value: unknown) {
    super(typeof value === 'string' ? value : undefined, { cause: value })
  }
}

/** Hono converts thrown values to Error before it calls onError. */
export function preserveThrownValue<R>(
  handler: (c: Context, next: Next) => R,
): (c: Context, next: Next) => Promise<Awaited<R>> {
  return Object.assign(async (c: Context, next: Next): Promise<Awaited<R>> => {
    try {
      return await handler(c, next)
    } catch (error) {
      if (error instanceof Error) throw error

      throw new ThrownValue(error)
    }
  }, handler)
}
