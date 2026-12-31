import { createFileRoute } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { FeatureBrowser } from '@/components/features/feature-browser'
import { SiteFooter, SiteHeader } from '@/components/site/chrome'
import { loadFeatures } from '@/lib/features'
import { appName } from '@/lib/shared'
import { siteMeta } from '@/lib/site-meta'

const summary =
  'What works in Piston today, what is being built and what still needs a design.'

export const Route = createFileRoute('/features')({
  component: Features,
  loader: () => loadFeatures(),
  staleTime: Infinity,
  head: () => ({ meta: siteMeta(`Features | ${appName}`, summary) }),
})

function Features(): ReactElement {
  return (
    <div className="public-site">
      <SiteHeader />
      <main id="main-content">
        <div className="site-red">
          <div className="site-wrap feature-hero">
            <h1>Features</h1>
            <p>{summary} There is no release yet.</p>
          </div>
        </div>
        <FeatureBrowser areas={Route.useLoaderData()} />
      </main>
      <SiteFooter />
    </div>
  )
}
