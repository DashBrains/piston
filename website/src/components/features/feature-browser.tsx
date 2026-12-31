import { Link } from '@tanstack/react-router'
import { useState, type ReactElement } from 'react'
import { StatusMark } from './status-mark'
import {
  featureStatuses,
  type FeatureStatus,
  type PageStatus,
} from '@/lib/feature-status'
import { type FeatureArea, type FeaturePage } from '@/lib/features'

const statusNames: Record<PageStatus, string> = {
  built: 'Built',
  'in progress': 'In progress',
  'partly designed': 'Partly designed',
  designed: 'Designed',
  'not designed': 'Not designed',
}

/** Lists every feature by area and page. A status button narrows the list. */
export function FeatureBrowser({
  areas,
}: {
  areas: readonly FeatureArea[]
}): ReactElement {
  const [shown, setShown] = useState<FeatureStatus | undefined>()
  const visible = keepStatus(areas, shown)

  return (
    <div className="site-wrap feature-browser">
      <div className="feature-filter" role="group" aria-label="Show features">
        {featureStatuses.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={shown === status}
            onClick={() => setShown(shown === status ? undefined : status)}
          >
            <StatusMark status={status} />
            {statusNames[status]}
            <strong>{countFeatures(keepStatus(areas, status))}</strong>
          </button>
        ))}
      </div>
      {visible.length === 0 && (
        <p className="feature-empty">
          No feature has this status yet. Select the button again to see them
          all.
        </p>
      )}
      {visible.map((area) => (
        <section key={area.title}>
          <h2>{area.title}</h2>
          <ul>
            {area.pages.map((page) => (
              <PageRow key={page.slug} page={page} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}

function PageRow({ page }: { page: FeaturePage }): ReactElement {
  return (
    <li className="feature-page">
      <div>
        <h3>
          <Link to="/docs/$" params={{ _splat: page.slug }}>
            {page.title}
          </Link>
        </h3>
        <p>{statusNames[page.status]}</p>
      </div>
      <ul>
        {page.features.map((feature) => (
          <li key={feature.name}>
            <StatusMark status={feature.status} />
            <span>
              {feature.name}
              <span className="sr-only">, {feature.status}</span>
            </span>
          </li>
        ))}
      </ul>
    </li>
  )
}

function keepStatus(
  areas: readonly FeatureArea[],
  status: FeatureStatus | undefined,
): readonly FeatureArea[] {
  if (status === undefined) return areas

  return areas.flatMap((area) => {
    const pages = area.pages.flatMap((page) => {
      const features = page.features.filter((item) => item.status === status)

      return features.length > 0 ? [{ ...page, features }] : []
    })

    return pages.length > 0 ? [{ ...area, pages }] : []
  })
}

function countFeatures(areas: readonly FeatureArea[]): number {
  return areas
    .flatMap((area) => area.pages)
    .reduce((total, page) => total + page.features.length, 0)
}
