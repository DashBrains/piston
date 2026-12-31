import { type Context } from 'hono'
import { html } from 'hono/html'
import { type ContentfulStatusCode } from 'hono/utils/http-status'
import { type Layout, type View, render } from '../responses/index.js'
import { logError } from './log-error.js'

export type ErrorPage = View<{ status: number; message: string }>

export interface ErrorAppearance {
  readonly errorPage: ErrorPage | null
  readonly layout: Layout | null
}

export async function renderErrorPage(
  c: Context,
  status: ContentfulStatusCode,
  message: string,
  error: unknown,
  { errorPage, layout }: ErrorAppearance,
): Promise<Response> {
  const development = (
    import.meta as ImportMeta & {
      readonly PISTON_DEV_ERROR_PAGES?: boolean
    }
  ).PISTON_DEV_ERROR_PAGES

  if (status === 500 && development === true) {
    return builtInPage(c, status, message, await errorDetails(error))
  }

  if (errorPage !== null) {
    try {
      c.header('content-type', 'text/html; charset=UTF-8')

      return await render(c, errorPage, {
        layout,
        props: { status, message },
        status,
      })
    } catch (failure) {
      logError(failure)
    }
  }

  return builtInPage(c, status, message)
}

async function builtInPage(
  c: Context,
  status: ContentfulStatusCode,
  message: string,
  details?: Awaited<ReturnType<typeof html>>,
): Promise<Response> {
  return c.html(
    await html`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <title>${status} ${message}</title>
        </head>
        <body>
          <main>
            <h1>${status}</h1>
            <p>${message}</p>
            ${details}
          </main>
        </body>
      </html>`,
    status,
  )
}

function errorDetails(error: unknown): ReturnType<typeof html> {
  if (!(error instanceof Error)) {
    return html`<h2>Thrown value</h2>
      <pre>${describe(error)}</pre>`
  }

  return html`<h2>${error.name}</h2>
    <p>${error.message}</p>
    <h3>Stack trace</h3>
    <pre>${error.stack}</pre>
    <h3>Cause</h3>
    <pre>${describe(error.cause)}</pre>`
}

function describe(value: unknown): string {
  if (value === undefined) return ''
  if (typeof value === 'string') return value

  try {
    if (value instanceof Error) return String(value)

    return JSON.stringify(value, null, 2) ?? String(value)
  } catch {
    return 'The value could not be displayed.'
  }
}
