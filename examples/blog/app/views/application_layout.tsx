import { type Child } from 'hono/jsx'

export function ApplicationLayout({ children }: { children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="stylesheet" href="/styles.css" />
      </head>
      <body>
        <header>
          <a href={pathTo(PostsController, 'index')}>Blog</a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  )
}
