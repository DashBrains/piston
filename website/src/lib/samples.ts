import { createServerFn } from '@tanstack/react-start'

import { samples, type Sample } from '@/components/home/samples'

export type HighlightedSample = Omit<Sample, 'code'> & {
  readonly html: string
}

export const loadSamples = createServerFn({ method: 'GET' }).handler(
  async (): Promise<HighlightedSample[]> => {
    const [core, engine, typescript] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
      import('shiki/langs/typescript.mjs'),
    ])

    const theme = core.createCssVariablesTheme()

    const highlighter = await core.createHighlighterCore({
      themes: [theme],
      langs: [typescript.default],
      engine: engine.createJavaScriptRegexEngine(),
    })

    return samples.map(({ code, ...sample }) => ({
      ...sample,
      html: highlighter.codeToHtml(code, {
        lang: 'typescript',
        theme: 'css-variables',
      }),
    }))
  },
)
