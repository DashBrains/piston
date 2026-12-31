import { createFileRoute, Link } from '@tanstack/react-router'
import { HomeLayout } from 'fumadocs-ui/layouts/home'
import { type ReactElement } from 'react'

import { SampleBrowser } from '@/components/home/sample-browser'
import { baseOptions } from '@/lib/layout.shared'
import { loadSamples } from '@/lib/samples'
import { repositoryUrl } from '@/lib/shared'

const description =
  'Piston is a planned Rails-style framework for Cloudflare Workers, built on Hono. Write models, jobs, controllers and Durable Objects as plain classes.'

export const Route = createFileRoute('/')({
  component: Home,
  loader: () => loadSamples(),
  staleTime: Infinity,
  head: () => ({
    meta: [
      { title: 'Piston, Rails conventions for Cloudflare Workers' },
      { name: 'description', content: description },
    ],
  }),
})

const objectShapes = [
  {
    title: 'One object for everyone',
    code: 'LiveScores.get()',
    text: 'Send every request for a rate-limited API through one caller that keeps the answers. With no name, get() returns the single instance.',
  },
  {
    title: 'One object per customer',
    code: "Store.findBy({ domain: 'acme.example' })",
    text: 'Give each store its own database. The registry maps a domain to a permanent ID, so a store can change its domain and keep its data.',
  },
  {
    title: 'One object per room',
    code: 'Room.get(roomId).connect(request)',
    text: 'Hold the WebSocket connections of one chat or document. Idle rooms hibernate while their clients stay connected.',
  },
] as const

const platformLimits = [
  {
    limit: 'D1 has no interactive transactions',
    response:
      'Piston offers batch() on D1. It offers transaction() only on Postgres and inside a Durable Object.',
  },
  {
    limit: 'Queues delay a message for 24 hours at most',
    response:
      'Piston stores a job with a longer delay in your database and queues it shortly before it is due.',
  },
  {
    limit: 'Cloudflare cannot list objects by name',
    response:
      'Piston records each registered object in D1, so you can find, count and migrate them.',
  },
] as const

function Home(): ReactElement {
  const samples = Route.useLoaderData()

  return (
    <HomeLayout {...baseOptions()}>
      <div className="flex-1">
        <section className="mx-auto w-full max-w-(--fd-layout-width) px-6 pt-16 pb-12 lg:pt-24 lg:pb-16">
          <h1 className="nameplate max-w-[17ch] text-4xl leading-[1.05] sm:text-5xl lg:text-6xl">
            Rails conventions for Cloudflare Workers
          </h1>
          <p className="text-fd-muted-foreground mt-6 max-w-[58ch] text-lg leading-relaxed">
            Write a model, a job or a Durable Object as a plain class. Piston
            derives the table, queue, binding and Worker config from it. It runs
            on Hono and Drizzle. You can use either one directly.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4">
            <Link
              to="/docs/$"
              params={{ _splat: 'design/conventions' }}
              className="bg-fd-primary text-fd-primary-foreground focus-visible:outline-fd-ring rounded-md px-5 py-2.5 font-semibold hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              Read the design
            </Link>
            <p className="text-fd-muted-foreground max-w-[44ch] text-[0.9375rem]">
              There is no package to install yet. Piston is being designed{' '}
              <a
                href={repositoryUrl}
                className="text-fd-foreground underline underline-offset-4"
              >
                in the open on GitHub
              </a>
              , and this page shows the planned API.
            </p>
          </div>
        </section>

        <section
          aria-label="What each file sets up"
          className="bg-enamel text-enamel-text"
        >
          <div className="mx-auto w-full max-w-(--fd-layout-width)">
            <SampleBrowser samples={samples} />
          </div>
        </section>

        <section className="mx-auto w-full max-w-(--fd-layout-width) px-6 py-16 lg:py-24">
          <h2 className="nameplate max-w-[24ch] text-2xl leading-tight sm:text-3xl">
            Durable Objects, from one to one per customer
          </h2>
          <dl className="mt-10">
            {objectShapes.map(({ title, code, text }) => (
              <div
                key={title}
                className="border-fd-border grid gap-x-10 gap-y-2 border-t py-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
              >
                <dt>
                  <span className="text-lg font-semibold">{title}</span>
                  <code className="text-fd-primary mt-1.5 block font-mono text-[0.8125rem] break-words">
                    {code}
                  </code>
                </dt>
                <dd className="text-fd-muted-foreground max-w-[62ch] leading-relaxed">
                  {text}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="bg-fd-muted">
          <div className="mx-auto w-full max-w-(--fd-layout-width) px-6 py-16 lg:py-20">
            <h2 className="nameplate text-2xl leading-tight sm:text-3xl">
              The platform’s limits stay in view
            </h2>
            <dl className="mt-8 grid gap-x-10 gap-y-8 lg:grid-cols-3">
              {platformLimits.map(({ limit, response }) => (
                <div key={limit}>
                  <dt className="font-semibold">{limit}</dt>
                  <dd className="text-fd-muted-foreground mt-2 leading-relaxed">
                    {response}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      </div>
    </HomeLayout>
  )
}
