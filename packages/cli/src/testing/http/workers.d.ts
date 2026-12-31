// The CLI builds with Node's types. Test code runs in workerd.
declare module 'cloudflare:workers' {
  export const env: Readonly<Record<string, unknown>>
  export const exports: {
    readonly default: {
      fetch(url: string, init: RequestInit): Promise<Response>
    }
  }
}
