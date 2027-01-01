import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  planRoutes,
  type RouteAddition,
} from '../../src/generators/routes-file.js'

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(import.meta.dirname, '../fixtures/copy-routes-'))
  mkdirSync(path.join(root, 'config'))
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function edit(
  source: string | undefined,
  route: RouteAddition = addition,
): ReturnType<typeof planRoutes> {
  if (source !== undefined)
    writeFileSync(path.join(root, 'config/routes.ts'), source)

  return planRoutes(root, [route])
}

const addition = { method: 'resources', controller: 'PostsController' } as const

test('adds a resource while preserving indentation and an alternate parameter', async () => {
  const source =
    "export default routes(function (router) {\n\trouter.get('/health', health)\n})\n"

  expect(await edit(source)).toEqual({
    file: {
      path: 'config/routes.ts',
      content: source.replace('})', '\trouter.resources(PostsController)\n})'),
      edit: { verb: 'route', previous: source },
      detail: 'router.resources(PostsController)',
    },
  })
})

test('leaves an equivalent registration with options untouched', async () => {
  const source =
    "export default routes((r) => r.resources(PostsController, { only: ['index'] }))\n"

  expect(await edit(source)).toEqual({
    file: {
      path: 'config/routes.ts',
      content: source,
      edit: { verb: 'route', previous: source },
    },
  })
})

test('expands a concise arrow callback', async () => {
  const source =
    "export default routes((draw) => draw.root(HomeController, 'index'))\n"

  expect((await edit(source))?.file?.content).toBe(
    [
      'export default routes((draw) => {',
      "  draw.root(HomeController, 'index')",
      '  draw.resources(PostsController)',
      '})',
      '',
    ].join('\n'),
  )
})

test.each([
  undefined,
  'export default routes(draw)',
  'export default makeRoutes((r) => r.root(HomeController))',
  'export default routes((r) => {',
  'export default routes(function (this: RouteBuilder, r) {})',
])('prints the manual registration for %s', async (source) => {
  expect(await edit(source)).toEqual({
    warning: 'Add r.resources(PostsController) to config/routes.ts.',
  })
})

test('recognizes an existing controller action with different quote style', async () => {
  const source =
    'export default routes((r) => r.get("/dashboard", DashboardController, "index"))\n'

  expect(
    (
      await edit(source, {
        method: 'get',
        path: '/dashboard',
        controller: 'DashboardController',
        action: 'index',
      })
    )?.file?.content,
  ).toBe(source)
})

test('finds a matching call in the draw function body', async () => {
  const source =
    'export default routes((r) => {\n  if (enabled) r.resources(PostsController)\n})\n'

  expect(await edit(source)).toEqual({
    file: {
      path: 'config/routes.ts',
      content: source,
      edit: { verb: 'route', previous: source },
    },
  })
})

test('ignores comments, strings and a nested callback with its own router', async () => {
  const statements = `  // r.resources(PostsController)
  r.get('/health', (c) => c.text('r.resources(PostsController)'))
  r.resources(AccountsController, (r) => {
    r.resources(PostsController)
  })`

  const source = `export default routes((r) => {\n${statements}\n})\n`

  expect((await edit(source))?.file?.content).toBe(
    `export default routes((r) => {\n${statements}\n  r.resources(PostsController)\n})\n`,
  )
})

test('expands an already formatted multiline concise arrow', async () => {
  const expression = `  r.get(
    '/with-a-long-path/with-a-longer-path',
    BillingAccountingStatusController,
    'monthlyAccountReport',
  )`

  const source = `export default routes((r) =>\n${expression},\n)\n`

  expect((await edit(source))?.file?.content).toBe(
    `export default routes((r) => {\n${expression}\n  r.resources(PostsController)\n})\n`,
  )
})

test('adds a top-level resource beside scopes and ignores a scoped registration', async () => {
  const scope = `  r.scope('/admin/:store', (r) => {
    r.resources(AdminProductsController, { path: 'products' })
    r.resources(PostsController)
  })`

  const source = `export default routes((r) => {\n${scope}\n})\n`

  expect((await edit(source))?.file?.content).toBe(
    `export default routes((r) => {\n${scope}\n  r.resources(PostsController)\n})\n`,
  )
})

test('expands a concise arrow containing a scope', async () => {
  const scope = `  r.scope('/admin/:store', (r) => {
    r.resources(AdminProductsController, { path: 'products' })
  })`

  const source = `export default routes((r) =>\n${scope},\n)\n`

  expect((await edit(source))?.file?.content).toBe(
    `export default routes((r) => {\n${scope}\n  r.resources(PostsController)\n})\n`,
  )
})

test('leaves a top-level resource with a path option untouched', async () => {
  const source =
    "export default routes((r) => r.resources(PostsController, { path: 'articles' }))\n"

  expect(await edit(source)).toEqual({
    file: {
      path: 'config/routes.ts',
      content: source,
      edit: { verb: 'route', previous: source },
    },
  })
})

const usePublicFiles = { method: 'use', middleware: 'publicFiles' } as const

test('adds r.use(publicFiles()) as the first statement alongside new routes', async () => {
  const source =
    "export default routes((r) => {\n  r.root(HomeController, 'index')\n})\n"

  writeFileSync(path.join(root, 'config/routes.ts'), source)

  const edited = await planRoutes(root, [
    usePublicFiles,
    { method: 'resources', controller: 'InvoicesController' },
    {
      method: 'get',
      path: '/invoices/:id/pdf',
      controller: 'InvoicesController',
      action: 'pdf',
    },
  ])

  expect(edited?.file?.content).toBe(
    [
      'export default routes((r) => {',
      '  r.use(publicFiles())',
      "  r.root(HomeController, 'index')",
      '  r.resources(InvoicesController)',
      "  r.get('/invoices/:id/pdf', InvoicesController, 'pdf')",
      '})',
      '',
    ].join('\n'),
  )
})

test('adds r.use(publicFiles()) first in an empty block and in a concise arrow', async () => {
  const empty = 'export default routes((r) => {})\n'
  writeFileSync(path.join(root, 'config/routes.ts'), empty)

  expect(
    (await planRoutes(root, [usePublicFiles, addition]))?.file?.content,
  ).toBe(
    [
      'export default routes((r) => {',
      '  r.use(publicFiles())',
      '  r.resources(PostsController)',
      '})',
      '',
    ].join('\n'),
  )

  const concise =
    "export default routes((draw) => draw.root(HomeController, 'index'))\n"

  writeFileSync(path.join(root, 'config/routes.ts'), concise)

  expect(
    (await planRoutes(root, [usePublicFiles, addition]))?.file?.content,
  ).toBe(
    [
      'export default routes((draw) => {',
      '  draw.use(publicFiles())',
      "  draw.root(HomeController, 'index')",
      '  draw.resources(PostsController)',
      '})',
      '',
    ].join('\n'),
  )
})

test('recognizes a top-level use of publicFiles with a custom base path', async () => {
  const custom =
    "export default routes((r) => {\n  r.use(publicFiles('/media'))\n  r.resources(PostsController)\n})\n"

  expect(await edit(custom, usePublicFiles)).toEqual({
    file: {
      path: 'config/routes.ts',
      content: custom,
      edit: { verb: 'route', previous: custom },
    },
  })
})

test.each([
  ['', "router.use('/admin', publicFiles())"],
  ['', "router.scope('/admin', (r) => { r.use(publicFiles()) })"],
  ['', 'if (enabled) router.use(publicFiles())'],
  ['', 'other.use(publicFiles())'],
  ['', 'const middleware = publicFiles()'],
  ['const middleware = publicFiles()\n', 'router.use(middleware)'],
  [
    "import { publicFiles as serveFiles } from '@pistonjs/storage'\n",
    'router.use(serveFiles())',
  ],
])(
  'prints the manual middleware line and still adds routes (%s %s)',
  async (prefix, statement) => {
    const source = `${prefix}export default routes((router) => {\n  ${statement}\n})\n`
    writeFileSync(path.join(root, 'config/routes.ts'), source)

    expect(await planRoutes(root, [usePublicFiles, addition])).toMatchObject({
      warning: 'Add router.use(publicFiles()) to config/routes.ts.',
      file: {
        content: source.replace(
          '\n})',
          '\n  router.resources(PostsController)\n})',
        ),
      },
    })

    expect(await edit(source, usePublicFiles)).toEqual({
      warning: 'Add router.use(publicFiles()) to config/routes.ts.',
    })
  },
)

test('puts middleware above the comment attached to the first route', async () => {
  const source = `export default routes((r) => {\n  // @ts-expect-error This example relies on a dynamic action\n  r.get('/example', PostsController, action)\n})\n`

  expect((await edit(source, usePublicFiles))?.file?.content).toBe(
    source.replace('{\n', '{\n  r.use(publicFiles())\n'),
  )
})

test('keeps a directive with the first resource when adding middleware and a download', async () => {
  const source = `export default routes((r) => {\n  // @ts-expect-error Deliberately invalid options\n  r.resources(PostsController, options)\n})\n`
  writeFileSync(path.join(root, 'config/routes.ts'), source)

  const edited = await planRoutes(root, [
    usePublicFiles,
    addition,
    {
      method: 'get',
      path: '/posts/:id/pdf',
      controller: 'PostsController',
      action: 'pdf',
    },
  ])

  expect(edited?.file?.content).toBe(
    source.replace(
      '{\n',
      "{\n  r.use(publicFiles())\n  r.get('/posts/:id/pdf', PostsController, 'pdf')\n",
    ),
  )
})

test.each([
  '(router.root(HomeController))',
  '[router.root(HomeController)]',
  '`route`',
])(
  'avoids joining middleware to %s in a block or concise callback',
  async (expression) => {
    for (const body of [`{\n  ${expression}\n}`, expression]) {
      const source = `export default routes((router) => ${body})\n`
      writeFileSync(path.join(root, 'config/routes.ts'), source)

      expect(await planRoutes(root, [usePublicFiles, addition])).toMatchObject({
        warning: 'Add router.use(publicFiles()) to config/routes.ts.',
        file: {
          content: `export default routes((router) => {\n  ${expression}\n  router.resources(PostsController)\n})\n`,
        },
      })
    }
  },
)

test('prints the manual publicFiles() line when the routes file has an unusual shape', async () => {
  expect(await edit('export default routes(draw)', usePublicFiles)).toEqual({
    warning: 'Add r.use(publicFiles()) to config/routes.ts.',
  })
})
