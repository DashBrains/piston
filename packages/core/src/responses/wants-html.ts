import { type Context } from 'hono'
import { accepts } from 'hono/accepts'

/**
 * Tells whether a browser opened a page or sent a form. Its Accept header names
 * HTML first. Other clients, and `fetch()` in a page, get JSON.
 */
export function wantsHtml(c: Context): boolean {
  const type = accepts(c, {
    header: 'Accept',
    supports: ['application/json', 'text/html'],
    default: 'application/json',
  })

  return type === 'text/html'
}
