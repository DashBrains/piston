import {
  type HTMLRewriter as WorkerHTMLRewriter,
  type Response as WorkerResponse,
} from '@cloudflare/workers-types/index.js'

declare const HTMLRewriter: typeof WorkerHTMLRewriter
declare const Response: typeof WorkerResponse

/** Reads the error text referenced by invalid controls. */
export async function htmlFields(
  page: string,
): Promise<ReadonlyMap<string, readonly string[]>> {
  const controls = new Map<string, Set<string>>()
  const reader = new HTMLRewriter()

  for (const tag of ['input', 'select', 'textarea']) {
    reader.on(`${tag}[name][aria-invalid="true"][aria-describedby]`, {
      element(element) {
        const name = element.getAttribute('name')
        const description = element.getAttribute('aria-describedby')

        if (name === null || !description) return

        const field = unescapeText(name)
        const ids = controls.get(field) ?? new Set<string>()

        for (const id of description.split(/[\t\n\f\r ]+/)) {
          if (id !== '') ids.add(id)
        }

        controls.set(field, ids)
      },
    })
  }

  await reader.transform(new Response(page)).text()

  const ids = new Set([...controls.values()].flatMap((values) => [...values]))
  const descriptions = new Map<string, string>()
  const messages = new HTMLRewriter()

  for (const id of ids) {
    const selector = id.replaceAll('\\', '\\\\').replaceAll('"', '\\"')

    messages.on(`[id="${selector}"]`, {
      text(chunk) {
        descriptions.set(id, (descriptions.get(id) ?? '') + chunk.text)
      },
    })
  }

  if (ids.size > 0) await messages.transform(new Response(page)).text()

  const fields = new Map<string, readonly string[]>()

  for (const [name, ids] of controls) {
    const errors = [...ids]
      .map((id) => unescapeText(descriptions.get(id) ?? '').trim())
      .filter((message) => message !== '')

    if (errors.length > 0) fields.set(name, errors)
  }

  return fields
}

// HTMLRewriter returns raw text. Decode the escapes Piston's views emit.
function unescapeText(text: string): string {
  return text
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
}
