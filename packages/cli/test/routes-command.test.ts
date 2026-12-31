import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { formatRoutes } from '../src/routes/format.js'
import {
  copyModelsFixture,
  fixtures,
  runPiston,
} from './support/models-fixture.js'

const tempRoots: string[] = []

afterEach(() => {
  for (const dir of tempRoots.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function copyFixture(name: string): string {
  const root = mkdtempSync(path.join(fixtures, `copy-${name}-`))
  tempRoots.push(root)

  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
    const source = path.join(fixtures, name, entry)

    if (existsSync(source)) {
      cpSync(source, path.join(root, entry), { recursive: true })
    }
  }

  return root
}

test('piston routes lists aligned routes in matching order without starting a server', async () => {
  const root = copyFixture('routing')
  const result = await runPiston(root, ['routes'])

  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')

  expect(result.stdout.split('\n')).toEqual([
    'GET        /health                               (handler)',
    'GET        /                                     PostsController#index',
    'GET        /posts                                PostsController#index',
    'GET        /posts/new                            PostsController#new',
    'POST       /posts                                PostsController#create',
    'GET        /posts/:id                            PostsController#show',
    'GET        /posts/:id/edit                       PostsController#edit',
    'PATCH|PUT  /posts/:id                            PostsController#update',
    'DELETE     /posts/:id                            PostsController#destroy',
    'POST       /posts/:postId/comments               CommentsController#create',
    'GET        /posts/:postId/comments/:id           CommentsController#show',
    'GET        /blog_posts                           BlogPostsController#index',
    'POST       /blog_posts/:blogPostId/comments      CommentsController#create',
    'GET        /blog_posts/:blogPostId/comments/:id  CommentsController#show',
    'GET        /article/:id                          PostsController#show',
    'POST       /write                                PostsController#create',
    'PATCH|PUT  /write                                PostsController#edit',
    'DELETE     /write                                PostsController#destroy',
    'GET        /method                               method',
    'POST       /method                               method',
    'PATCH      /method                               method',
    'PUT        /method                               method',
    'DELETE     /method                               method',
  ])

  expect(existsSync(path.join(root, '.cloudflare'))).toBe(false)
})

test('piston routes filters lines by text and supports --json', async () => {
  const root = copyFixture('routing')

  const filtered = await runPiston(root, ['routes', 'comments'])
  expect(filtered.status).toBe(0)
  expect(filtered.stderr).toBe('')

  expect(filtered.stdout.split('\n')).toEqual([
    'POST  /posts/:postId/comments               CommentsController#create',
    'GET   /posts/:postId/comments/:id           CommentsController#show',
    'POST  /blog_posts/:blogPostId/comments      CommentsController#create',
    'GET   /blog_posts/:blogPostId/comments/:id  CommentsController#show',
  ])

  const missing = await runPiston(root, ['routes', 'nonexistent'])

  expect(missing).toEqual({
    status: 0,
    stdout: 'No matching routes.',
    stderr: '',
  })

  const json = await runPiston(root, ['routes', '--json'])
  expect(json.status).toBe(0)
  expect(json.stderr).toBe('')

  const parsed = JSON.parse(json.stdout) as unknown[]

  expect(parsed[0]).toEqual({
    method: 'GET',
    path: '/health',
    handler: null,
  })

  expect(parsed[1]).toEqual({
    method: 'GET',
    path: '/',
    controller: 'PostsController',
    action: 'index',
  })

  expect(parsed).toContainEqual({
    method: 'PATCH',
    path: '/posts/:id',
    controller: 'PostsController',
    action: 'update',
  })

  expect(parsed).toContainEqual({
    method: 'PUT',
    path: '/posts/:id',
    controller: 'PostsController',
    action: 'update',
  })

  expect(parsed).toContainEqual({
    method: 'GET',
    path: '/method',
    handler: 'method',
  })

  const jsonFiltered = await runPiston(root, ['routes', 'health', '--json'])
  expect(jsonFiltered.status).toBe(0)

  expect(JSON.parse(jsonFiltered.stdout)).toEqual([
    { method: 'GET', path: '/health', handler: null },
  ])
})

test('piston routes runs on a database and JSX application without opening D1', async () => {
  const root = copyModelsFixture()
  tempRoots.push(root)

  mkdirSync(path.join(root, 'app/services'), { recursive: true })

  writeFileSync(
    path.join(root, 'app/services/connector.ts'),
    `import { connect } from 'cloudflare:sockets'
    export class Connector { open() { return connect('example.test:80') } }`,
  )

  const result = await runPiston(root, ['routes'])
  expect(result.status).toBe(0)
  expect(result.stderr).toBe('')
  expect(result.stdout).toContain('PostsController#index')
  expect(existsSync(path.join(root, '.cloudflare'))).toBe(false)
})

test('piston routes handles empty routes, invalid exports and bad options', async () => {
  const root = copyFixture('app')

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    'export default routes(() => {})\n',
  )

  expect(await runPiston(root, ['routes'])).toEqual({
    status: 0,
    stdout: 'No routes.',
    stderr: '',
  })

  expect(await runPiston(root, ['routes', '--json'])).toEqual({
    status: 0,
    stdout: '[]',
    stderr: '',
  })

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    "import { Hono } from 'hono'\nexport default new Hono()\n",
  )

  expect(await runPiston(root, ['routes'])).toMatchObject({
    status: 1,
    stderr:
      'config/routes.ts must export the result of routes((r) => { ... }).',
  })

  rmSync(path.join(root, 'config/routes.ts'))

  expect(await runPiston(root, ['routes'])).toMatchObject({
    status: 1,
    stderr:
      'config/routes.ts is missing. Create it with "export default routes((r) => { ... })".',
  })

  expect(
    (await runPiston(root, ['routes', '--controller', 'posts'])).status,
  ).toBe(2)

  expect((await runPiston(root, ['routes', 'one', 'two'])).status).toBe(2)
  expect((await runPiston(root, ['routes', '--help'])).status).toBe(0)
})

test('formatRoutes preserves matching order when another PUT sits between PATCH and PUT', () => {
  const output = formatRoutes(
    [
      {
        method: 'PATCH',
        path: '/posts/:id',
        controller: 'PostsController',
        action: 'update',
      },
      {
        method: 'PUT',
        path: '/posts/:id',
        controller: 'OtherController',
        action: 'replace',
      },
      {
        method: 'PUT',
        path: '/posts/:id',
        controller: 'PostsController',
        action: 'update',
      },
    ],
    { json: false },
  )

  expect(output.trim().split('\n')).toEqual([
    'PATCH  /posts/:id  PostsController#update',
    'PUT    /posts/:id  OtherController#replace',
    'PUT    /posts/:id  PostsController#update',
  ])
})
