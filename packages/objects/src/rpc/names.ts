const handlers = [
  'fetch',
  'connect',
  'alarm',
  'webSocketMessage',
  'webSocketClose',
  'webSocketError',
] as const

const stubNames = ['name', 'id', 'dup', 'then'] as const

const internalNames = [
  'constructor',
  'cached',
  'transaction',
  'laterIn',
  'broadcast',
  'connections',
  'ctx',
  'env',
] as const

export type ReservedMethod =
  | (typeof handlers)[number]
  | (typeof stubNames)[number]
  | (typeof internalNames)[number]

export function isHandler(name: string): boolean {
  return handlers.some((handler) => handler === name)
}

export function isReservedMethod(name: string): boolean {
  return (
    isHandler(name) ||
    stubNames.some((reserved) => reserved === name) ||
    internalNames.some((reserved) => reserved === name) ||
    name.startsWith('~piston:')
  )
}

export function objectMethods(prototype: object, base: object): string[] {
  const methods: string[] = []
  const seen = new Set<string>(internalNames)
  let parent: object | null = prototype

  while (parent !== base && parent !== null) {
    const descriptors = Object.getOwnPropertyDescriptors(parent)

    for (const [name, descriptor] of Object.entries(descriptors)) {
      if (seen.has(name)) continue

      seen.add(name)
      const method: unknown = descriptor.value

      if (typeof method !== 'function') continue

      if (stubNames.some((reserved) => reserved === name)) {
        throw new TypeError(
          `${prototype.constructor.name}.${name}() conflicts with a Cloudflare Durable Object stub property. Rename the method.`,
        )
      }

      if (name.startsWith('~piston:')) {
        throw new TypeError(
          `${prototype.constructor.name}.${name}() uses a name reserved by Piston. Rename the method.`,
        )
      }

      methods.push(name)
    }

    parent = Object.getPrototypeOf(parent)
  }

  return methods
}
