import { createFileRoute, notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import {
  DocsBody,
  DocsDescription,
  DocsPage,
  DocsTitle,
  MarkdownCopyButton,
  ViewOptionsPopover,
} from 'fumadocs-ui/layouts/docs/page'
import { Suspense, use } from 'react'
import { docsClient, source } from '@/lib/source'
import { appName, docsSourceUrl } from '@/lib/shared'
import { siteMeta } from '@/lib/site-meta'
import { TocPiston } from '@/components/docs/toc-piston'
import { useMDXComponents } from '@/components/mdx'
import { NotFoundMessage } from '@/components/not-found'

export const Route = createFileRoute('/docs/$')({
  component: Page,
  notFoundComponent: PageNotFound,
  loader: async ({ params }) => {
    const slugs = params._splat?.split('/') ?? []
    const data = await serverLoader({ data: slugs })
    await docsClient.getPage(data.path)?.preload()

    return data
  },
  head: ({ loaderData }) => ({
    meta: loaderData
      ? siteMeta(`${loaderData.title} | ${appName}`, loaderData.description)
      : siteMeta(`Page not found | ${appName}`),
  }),
})

const serverLoader = createServerFn({
  method: 'GET',
})
  .validator((slugs: string[]) => slugs)
  .handler(async ({ data: slugs }) => {
    const page = source.getPage(slugs)

    if (!page) throw notFound()

    return {
      path: page.path,
      title: page.data.title,
      description: page.data.description,
      markdownUrl: `${page.url}.md`,
    }
  })

function Content({
  path,
  title,
  description,
  markdownUrl,
}: {
  path: string
  title: string
  description?: string
  markdownUrl: string
}) {
  const page = docsClient.getPage(path)

  if (!page) throw new Error(`unknown page: ${path}`)

  const { toc } = use(page.load())
  const MDX = page.body

  return (
    <DocsPage
      toc={toc}
      tableOfContent={{ header: toc.length > 1 && <TocPiston /> }}
      footer={{ className: 'docs-pagination' }}
    >
      <DocsTitle>{title}</DocsTitle>
      <DocsDescription>{description}</DocsDescription>
      <div className="flex flex-row gap-2 items-center border-b -mt-4 pb-6">
        <MarkdownCopyButton markdownUrl={markdownUrl} />
        <ViewOptionsPopover
          markdownUrl={markdownUrl}
          githubUrl={`${docsSourceUrl}/${encodeURI(path)}`}
        />
      </div>
      <DocsBody>
        <MDX components={useMDXComponents()} />
      </DocsBody>
    </DocsPage>
  )
}

// The docs layout already renders around this route, so this adds no other.
function PageNotFound() {
  return (
    <DocsPage>
      <NotFoundMessage />
    </DocsPage>
  )
}

function Page() {
  const data = Route.useLoaderData()

  return (
    <Suspense>
      <Content {...data} />
    </Suspense>
  )
}
