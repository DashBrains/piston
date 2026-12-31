import { type BaseLayoutProps } from 'fumadocs-ui/layouts/shared'
import { railsSlug, repositoryUrl } from './shared'
import { Logo } from '@/components/logo'

export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: <Logo /> },
    links: [
      { text: 'Docs', url: '/docs', on: 'nav' },
      { text: 'Features', url: '/features' },
      { text: 'Blog', url: '/blog', active: 'nested-url' },
      { text: 'Coming from Rails', url: `/docs/${railsSlug}`, on: 'nav' },
    ],
    githubUrl: repositoryUrl,
  }
}
