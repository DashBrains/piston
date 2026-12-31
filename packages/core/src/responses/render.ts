import { type Context } from 'hono'
import { html } from 'hono/html'
// eslint-disable-next-line import-x/consistent-type-specifier-style -- An empty import would bundle JSX in JSON-only apps.
import type { Child, FC } from 'hono/jsx'
import { type ContentfulStatusCode } from 'hono/utils/http-status'

export type View<P> = FC<P>
export type Layout = View<{ children: Child }>

export interface RenderOptions {
  readonly status?: ContentfulStatusCode
}

export async function render<P extends object>(
  c: Context,
  view: View<P>,
  {
    layout,
    props,
    status,
  }: {
    layout: Layout | null
    props: P
    status: ContentfulStatusCode | undefined
  },
): Promise<Response> {
  const children = await view(props)
  const page = layout === null ? children : await layout({ children })

  const type = c.res.headers.get('content-type') ?? 'text/html; charset=UTF-8'

  return c.html(await html`<!DOCTYPE html>${page}`, status, {
    'content-type': type,
  })
}
