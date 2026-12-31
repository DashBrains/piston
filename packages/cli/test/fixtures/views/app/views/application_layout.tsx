import { type Child } from 'hono/jsx'

export function ApplicationLayout({ children }: { children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  )
}
