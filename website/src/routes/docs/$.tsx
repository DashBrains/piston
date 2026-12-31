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
import { DefaultNotFound } from 'fumadocs-ui/layouts/home/not-found'
import { Suspense, use } from 'react'
import { docsClient, source } from '@/lib/source'
import { appName, docsSourceUrl } from '@/lib/shared'
import { useMDXComponents } from '@/components/mdx'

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
      ? [
          { title: `${loaderData.title} | ${appName}` },
          { name: 'description', content: loaderData.description },
        ]
      : [],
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
    <DocsPage toc={toc}>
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
      <DefaultNotFound />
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
