import { createFileRoute, Link } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { SiteFooter, SiteHeader } from '@/components/site/chrome'
import { loadBlog } from '@/lib/blog'
import { appName } from '@/lib/shared'
import { siteMeta } from '@/lib/site-meta'

export const Route = createFileRoute('/blog/')({
  component: BlogIndex,
  loader: () => loadBlog(),
  staleTime: Infinity,
  head: () => ({ meta: siteMeta(`Blog | ${appName}`) }),
})

function BlogIndex(): ReactElement {
  const [featured, ...posts] = Route.useLoaderData()

  return (
    <div className="public-site">
      <SiteHeader />
      <main id="main-content">
        <div className="site-red blog-index">
          {featured ? (
            <Link
              to="/blog/$slug"
              params={{ slug: featured.slug }}
              className="site-wrap blog-hero"
            >
              <div>
                <h1>{featured.title}</h1>
                {featured.description && <p>{featured.description}</p>}
              </div>
              <img
                src="/art/request-cycle.svg"
                width="420"
                height="400"
                alt=""
              />
            </Link>
          ) : (
            <div className="site-wrap blog-hero">
              <h1>Blog</h1>
            </div>
          )}
        </div>
        {posts.length > 0 && (
          <ul className="site-wrap blog-index-list">
            {posts.map((post) => (
              <li key={post.slug}>
                <h2>
                  <Link to="/blog/$slug" params={{ slug: post.slug }}>
                    {post.title}
                  </Link>
                </h2>
                {post.description && <p>{post.description}</p>}
              </li>
            ))}
          </ul>
        )}
      </main>
      <SiteFooter />
    </div>
  )
}
