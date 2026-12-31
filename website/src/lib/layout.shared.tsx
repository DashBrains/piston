import { type BaseLayoutProps } from 'fumadocs-ui/layouts/shared'

import { repositoryUrl } from './shared'
import { Logo } from '@/components/logo'

export function baseOptions(): BaseLayoutProps {
  return {
    nav: { title: <Logo /> },
    links: [{ text: 'Docs', url: '/docs', active: 'nested-url' }],
    githubUrl: repositoryUrl,
  }
}
