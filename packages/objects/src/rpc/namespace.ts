import { exports } from 'cloudflare:workers'
import { type ObjectClass } from '../durable-object.js'

export function objectNamespace(object: ObjectClass): DurableObjectNamespace {
  const namespace = Reflect.get(exports, object.name) as
    DurableObjectNamespace | undefined

  if (typeof namespace?.getByName !== 'function') {
    throw new Error(
      `No Durable Object namespace named ${object.name} is available. Put the class in app/objects/ and configure its SQLite export in cloudflare.config.ts.`,
    )
  }

  return namespace
}
