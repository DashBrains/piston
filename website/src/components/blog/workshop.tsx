import { Link } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { type BlogEntry } from '@/lib/blog'

export function Workshop({
  posts,
}: {
  posts: readonly BlogEntry[]
}): ReactElement | null {
  if (posts.length === 0) return null

  return (
    <section className="site-wrap home-section workshop">
      <div className="workshop-heading">
        <h2>From the workshop</h2>
        <Link className="site-link" to="/blog">
          Read the blog
        </Link>
      </div>
      <div className="workshop-posts">
        {posts.map((post) => (
          <Link
            to="/blog/$slug"
            params={{ slug: post.slug }}
            key={post.slug}
            className="workshop-card"
          >
            <div className="workshop-art">
              <img
                src="/art/request-cycle.svg"
                width="240"
                height="240"
                alt=""
              />
            </div>
            <div>
              <h3>{post.title}</h3>
              {post.description && <p>{post.description}</p>}
            </div>
          </Link>
        ))}
      </div>
    </section>
  )
}
