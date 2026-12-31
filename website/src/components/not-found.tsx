import { Link } from '@tanstack/react-router'
import { HomeLayout } from 'fumadocs-ui/layouts/home'
import { type ReactElement } from 'react'
import { baseOptions } from '@/lib/layout.shared'

export function NotFoundMessage(): ReactElement {
  return (
    <div className="not-found">
      <h1>Page not found</h1>
      <p>
        No page has this address. Start from the{' '}
        <Link to="/docs/$" params={{ _splat: '' }}>
          docs
        </Link>{' '}
        or go to the <Link to="/">home page</Link>.
      </p>
    </div>
  )
}

export function NotFound(): ReactElement {
  return (
    <HomeLayout {...baseOptions()}>
      <NotFoundMessage />
    </HomeLayout>
  )
}
