import { expect, test } from 'vitest'
import { addRoute } from '../../src/generators/routes-file.js'

const addition = { method: 'resources', controller: 'PostsController' } as const

test('adds a resource while preserving indentation and an alternate parameter', () => {
  const source =
    "export default routes(function (router) {\n\trouter.get('/health', health)\n})\n"

  expect(addRoute(source, addition)).toEqual({
    file: {
      path: 'config/routes.ts',
      content: source.replace('})', '\trouter.resources(PostsController)\n})'),
      edit: { verb: 'route', previous: source },
      detail: 'router.resources(PostsController)',
    },
  })
})

test('leaves an equivalent registration with options untouched', () => {
  const source =
    "export default routes((r) => r.resources(PostsController, { only: ['index'] }))\n"

  expect(addRoute(source, addition)).toEqual({
    file: { path: 'config/routes.ts', content: source },
  })
})

test('expands a concise arrow callback', () => {
  const source =
    "export default routes((draw) => draw.root(HomeController, 'index'))\n"

  expect(addRoute(source, addition).file?.content).toBe(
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
])('prints the manual registration for %s', (source) => {
  expect(addRoute(source, addition)).toEqual({
    warning: 'Add r.resources(PostsController) to config/routes.ts.',
  })
})

test('recognizes an existing controller action with different quote style', () => {
  const source =
    'export default routes((r) => r.get("/dashboard", DashboardController, "index"))\n'

  expect(
    addRoute(source, {
      method: 'get',
      path: '/dashboard',
      controller: 'DashboardController',
      action: 'index',
    }).file?.content,
  ).toBe(source)
})

test('finds a matching call in the draw function body', () => {
  const source =
    'export default routes((r) => {\n  if (enabled) r.resources(PostsController)\n})\n'

  expect(addRoute(source, addition)).toEqual({
    file: { path: 'config/routes.ts', content: source },
  })
})
