declare module 'node:crypto' {
  export function scrypt(
    password: string,
    salt: Uint8Array,
    keyLength: number,
    options: { readonly N: number; readonly r: number; readonly p: number },
    callback: (error: Error | null, key: Uint8Array) => void,
  ): void

  export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean
}
