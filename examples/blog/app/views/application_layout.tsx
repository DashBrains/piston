import { type Child } from 'hono/jsx'

export function ApplicationLayout({ children }: { children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{`
          body { font: 1rem/1.5 system-ui, sans-serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
          label, input, textarea { display: block; }
          input, textarea, button { font: inherit; max-width: 100%; box-sizing: border-box; }
          section { margin-block: 2rem; }
          form > div { margin-block: 1rem; }
          form p { margin: 0.25rem 0; color: #b00020; }
          [aria-invalid] { outline: 2px solid #b00020; }
          article p, #comments li { white-space: pre-wrap; overflow-wrap: anywhere; }
        `}</style>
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
