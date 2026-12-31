import { createServerFn } from '@tanstack/react-start'
import { source } from './source'
import {
  featureStatuses,
  type FeatureStatus,
  type PageStatus,
} from './feature-status'

export interface Feature {
  readonly name: string
  readonly status: FeatureStatus
}

export interface FeaturePage {
  readonly title: string
  readonly slug: string
  readonly status: PageStatus
  readonly features: readonly Feature[]
}

export interface FeatureArea {
  readonly title: string
  readonly pages: readonly FeaturePage[]
}

/** Reads the `features` list of each design page, in the order of the sidebar. */
export const loadFeatures = createServerFn({ method: 'GET' }).handler(
  (): FeatureArea[] =>
    source.pageTree.children.flatMap((node) => {
      if (node.type !== 'folder') return []

      const pages = [node.index, ...node.children].flatMap((child) =>
        child?.type === 'page' ? toFeaturePage(child.url) : [],
      )

      return pages.length > 0 ? [{ title: String(node.name), pages }] : []
    }),
)

function toFeaturePage(url: string): FeaturePage[] {
  const page = source.getPages().find((candidate) => candidate.url === url)

  if (!page?.data.features) return []

  const features = Object.entries(page.data.features).map(([name, status]) => ({
    name,
    status,
  }))

  return [
    {
      title: page.data.title,
      slug: page.slugs.join('/'),
      status: pageStatus(features),
      features,
    },
  ]
}

function pageStatus(features: readonly Feature[]): PageStatus {
  const found = featureStatuses.filter((status) =>
    features.some((feature) => feature.status === status),
  )

  const [only] = found

  if (only && found.length === 1) return only

  if (found.includes('built') || found.includes('in progress')) {
    return 'in progress'
  }

  return 'partly designed'
}
