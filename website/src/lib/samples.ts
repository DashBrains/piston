import { createServerFn } from '@tanstack/react-start'
import { samples } from '@/components/home/samples'

export const loadSamples = createServerFn({ method: 'GET' }).handler(
  async () => {
    const { loadHighlighter } = await import('./highlight.server.mjs')
    const highlighter = await loadHighlighter()

    return Object.fromEntries(
      samples.map(({ id, code, lang }) => [
        id,
        highlighter.codeToHtml(code, {
          lang,
          theme: 'piston',
          tabindex: false,
        }),
      ]),
    )
  },
)
