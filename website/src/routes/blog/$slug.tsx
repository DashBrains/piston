import { createFileRoute, notFound } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { ReadNext, RequestCycle } from '@/components/blog/post-art'
import { getMDXComponents } from '@/components/mdx'
import { SiteFooter, SiteHeader } from '@/components/site/chrome'
import { blogClient, loadBlogPost } from '@/lib/blog'
import { appName } from '@/lib/shared'
import { siteMeta } from '@/lib/site-meta'

export const Route = createFileRoute('/blog/$slug')({
  component: BlogPost,
  loader: async ({ params }) => {
    const entry = await loadBlogPost({ data: params.slug })
    const post = blogClient.getPage(entry.path)

    if (!post) throw notFound()

    await post.preload()

    return entry
  },
  staleTime: Infinity,
  head: ({ loaderData }) => ({
    meta: loaderData
      ? siteMeta(`${loaderData.title} | ${appName}`, loaderData.description)
      : siteMeta(`Page not found | ${appName}`),
  }),
})

const components = getMDXComponents({ ReadNext, RequestCycle })

function BlogPost(): ReactElement {
  const { path, title } = Route.useLoaderData()
  const post = blogClient.getPage(path)

  if (!post) throw notFound()

  const Body = post.body

  return (
    <div className="public-site">
      <SiteHeader />
      <main id="main-content">
        <div className="site-red blog-post-header">
          <div className="site-wrap blog-hero">
            <h1>{title}</h1>
            <img src="/art/request-cycle.svg" width="340" height="340" alt="" />
          </div>
        </div>
        <article className="post-copy">
          <Body components={components} />
        </article>
      </main>
      <SiteFooter />
    </div>
  )
}
