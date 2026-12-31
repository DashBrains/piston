import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function run(...args: string[]) {
  return runPiston(root, args)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function write(file: string, content: string): void {
  const target = path.join(root, file)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
}

test('a scaffold dry run includes the migration and route without writing any files', async () => {
  const routes = read('config/routes.ts')

  const result = await run(
    'g',
    'scaffold',
    'BlogPost',
    'body:text',
    '--dry-run',
  )

  expect(result).toMatchObject({ status: 0, stderr: '' })
  expect(result.stdout).toMatch(/create\s+db\/migrate\/\d+_.*\.sql/)
  expect(result.stdout).toContain('route  config/routes.ts')
  expect(result.stdout).toContain('app/views/blog_posts/form.tsx')
  expect(read('config/routes.ts')).toBe(routes)
  expect(existsSync(path.join(root, 'app/models/blog_post.ts'))).toBe(false)
  expect(existsSync(path.join(root, 'db'))).toBe(false)
})

test('a collision stops the plan and the file can be skipped or replaced', async () => {
  const file = 'app/views/blog_posts/show.tsx'
  const original = 'export function BlogPostsShow() {}\n'
  write(file, original)
  const routes = read('config/routes.ts')
  const result = await run('g', 'scaffold', 'BlogPost')

  expect(result.status).toBe(1)
  expect(result.stderr).toContain(file)
  expect(existsSync(path.join(root, 'app/models/blog_post.ts'))).toBe(false)
  expect(existsSync(path.join(root, 'db'))).toBe(false)
  expect(read('config/routes.ts')).toBe(routes)

  expect(
    await run('g', 'scaffold', 'BlogPost', '--skip', '--no-migration'),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read(file)).toBe(original)
  expect(existsSync(path.join(root, 'db'))).toBe(false)
  expect(read('config/routes.ts')).toContain('r.resources(BlogPostsController)')

  expect(read('test/controllers/blog_posts_controller_test.ts')).not.toContain(
    'assertInvalid',
  )

  expect(
    await run('g', 'scaffold', 'BlogPost', '--force', '--no-migration'),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read(file)).toContain('function BlogPostsShow({ record }')
})

test('skipping a conflicting controller leaves its routes alone', async () => {
  const controller = 'app/controllers/blog_posts_controller.ts'

  const original =
    'export class BlogPostsController extends ApplicationController {}\n'

  const routes = read('config/routes.ts')
  write(controller, original)

  expect(
    await run('g', 'scaffold', 'BlogPost', '--skip', '--no-migration'),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read(controller)).toBe(original)
  expect(read('config/routes.ts')).toBe(routes)

  expect(
    await run('g', 'controller', 'BlogPosts', 'index', '--skip'),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read(controller)).toBe(original)
  expect(read('config/routes.ts')).toBe(routes)
})

test('controller aliases resolve to the same targets and collisions fail before writing', async () => {
  const first = await run('g', 'controller', 'Widgets', 'index', 'show')
  const second = await run('g', 'controller', 'widgets', 'index', 'show')

  const third = await run(
    'g',
    'controller',
    'WidgetsController',
    'index',
    'show',
  )

  expect(first.status).toBe(0)

  expect(second.stdout).toContain(
    'identical  app/controllers/widgets_controller.ts',
  )

  expect(third).toEqual(second)

  expect(
    await run(
      'g',
      'controller',
      'Widgets',
      'index',
      'show',
      'report',
      '--force',
    ),
  ).toMatchObject({ status: 0, stderr: '' })

  expect(read('config/routes.ts')).toContain(
    "r.get('/widgets/report', WidgetsController, 'report')\n  r.resources(WidgetsController)",
  )

  const badAction = await run('g', 'controller', 'Tools', 'form')

  expect(badAction).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('already uses this name'),
  })

  const duplicate = await run(
    'g',
    'controller',
    'Tools',
    'weeklyStats',
    'weekly_stats',
  )

  expect(duplicate).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('already in use'),
  })

  write(
    'app/services/people_controller.ts',
    'export class PeopleController {}\n',
  )

  const collision = await run('g', 'resource', 'Person', '--no-migration')

  expect(collision).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('app/services/people_controller.ts'),
  })

  expect(existsSync(path.join(root, 'app/models/person.ts'))).toBe(false)

  write('app/services/author_factory.ts', 'export class AuthorFactory {}\n')
  const factory = await run('g', 'scaffold', 'Author', '--no-migration')

  expect(factory).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('app/services/author_factory.ts'),
  })

  expect(existsSync(path.join(root, 'app/models/author.ts'))).toBe(false)

  write('app/services/charts_index.ts', 'export class ChartsIndex {}\n')
  const view = await run('g', 'controller', 'Charts', 'index')

  expect(view).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('app/services/charts_index.ts'),
  })

  expect(
    existsSync(path.join(root, 'app/controllers/charts_controller.ts')),
  ).toBe(false)
})
