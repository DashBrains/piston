import { DurableObject } from 'cloudflare:workers'

/** Confirms an explicit Cloudflare import wins over Piston's autoloaded name. */
export class NativeObject extends DurableObject {
  hasPistonGet(): boolean {
    return 'get' in NativeObject
  }
}
