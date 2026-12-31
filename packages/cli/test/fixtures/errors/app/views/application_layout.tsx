import { type Child } from 'hono/jsx'

export function ApplicationLayout({ children }: { children: Child }) {
  return (
    <html lang="en">
      <body>
        <main id="application">{children}</main>
      </body>
    </html>
  )
}
