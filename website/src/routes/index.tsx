import { createFileRoute } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { Workshop } from '@/components/blog/workshop'
import { EngineHero } from '@/components/home/engine'
import { Layers } from '@/components/home/layers'
import { RailsComparison } from '@/components/home/rails'
import {
  DeploymentSample,
  FeatureSamples,
  GeneratedFiles,
} from '@/components/home/sample-browser'
import { SiteFooter, SiteHeader } from '@/components/site/chrome'
import { loadBlog } from '@/lib/blog'
import { loadSamples } from '@/lib/samples'
import { siteMeta } from '@/lib/site-meta'

export const Route = createFileRoute('/')({
  component: Home,
  loader: async () => {
    const [highlighted, posts] = await Promise.all([loadSamples(), loadBlog()])

    return { highlighted, posts }
  },
  staleTime: Infinity,
  head: () => ({
    meta: siteMeta('PistonJS | Build the whole app. Ship it to Workers.'),
  }),
})

function Home(): ReactElement {
  const { highlighted, posts } = Route.useLoaderData()

  return (
    <div className="public-site">
      <SiteHeader />
      <main id="main-content">
        <EngineHero />
        <GeneratedFiles highlighted={highlighted} />
        <Layers />
        <FeatureSamples highlighted={highlighted} />
        <RailsComparison />
        <DeploymentSample />
        <Workshop posts={posts} />
      </main>
      <SiteFooter />
    </div>
  )
}
