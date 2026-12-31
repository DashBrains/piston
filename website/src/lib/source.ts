import { llms, loader } from 'fumadocs-core/source'
import { defineDocs } from 'fumadocs-mdx/macro'
import { pageSchema } from 'fumadocs-core/source/schema'
import { z } from 'zod'
import { featureStatuses } from './feature-status'
import { docsRoute } from './shared'

const docs = defineDocs({
  dir: 'content/docs',
  docs: {
    schema: pageSchema.extend({
      features: z.record(z.string(), z.enum(featureStatuses)).optional(),
    }),
  },
})

export const docsClient = docs.client()

export const source = loader(docs.toFumadocsSource(), {
  baseUrl: docsRoute,
})

export const docsLlms = llms(source, {
  renderPage: async (page) => `# ${page.data.title} (${page.url})

${await page.data.getText('processed')}`,
})
