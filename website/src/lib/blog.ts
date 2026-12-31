import { notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { loader } from 'fumadocs-core/source'
import { defineDocs } from 'fumadocs-mdx/macro'

const blog = defineDocs({ dir: 'content/blog' })
const blogSource = loader(blog.toFumadocsSource(), { baseUrl: '/blog' })

export const blogClient = blog.client()

export interface BlogEntry {
  readonly slug: string
  readonly title: string
  readonly description?: string | undefined
  readonly path: string
}

function toEntry(
  page: ReturnType<typeof blogSource.getPages>[number],
): BlogEntry {
  return {
    slug: page.slugs.join('/'),
    title: page.data.title,
    description: page.data.description,
    path: page.path,
  }
}

export const loadBlog = createServerFn({ method: 'GET' }).handler(() =>
  blogSource.getPages().map(toEntry),
)

export const loadBlogPost = createServerFn({ method: 'GET' })
  .validator((slug: string) => slug)
  .handler(({ data: slug }) => {
    const page = blogSource.getPage([slug])

    if (!page) throw notFound()

    return toEntry(page)
  })
