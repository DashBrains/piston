import { execFile } from 'node:child_process'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')
const repo = path.resolve(cli, '../..')

test('all three generators write applications that run in workerd', async () => {
  const root = copyModelsFixture()

  function write(relative: string, content: string): void {
    const file = path.join(root, relative)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, content)
  }

  async function run(...args: string[]): Promise<string> {
    const result = await runPiston(root, args)
    expect(result).toMatchObject({ status: 0, stderr: '' })

    return result.stdout
  }

  async function check(tool: string, args: string[]): Promise<string> {
    try {
      const result = await exec(process.execPath, [tool, ...args], {
        cwd: root,
        env: { ...process.env, NO_COLOR: '1', PWD: root },
        timeout: 40_000,
      })

      return result.stdout
    } catch (cause) {
      if (
        cause instanceof Error &&
        'stdout' in cause &&
        typeof cause.stdout === 'string'
      ) {
        throw new Error(`${cause.message}\n${cause.stdout}`, { cause })
      }

      throw cause
    }
  }

  try {
    mkdirSync(path.join(root, 'node_modules/@pistonjs'), { recursive: true })
    symlinkSync(cli, path.join(root, 'node_modules/@pistonjs/cli'), 'dir')

    const manifest = JSON.parse(
      readFileSync(path.join(root, 'package.json'), 'utf8'),
    ) as { dependencies: Record<string, string> }

    manifest.dependencies['@pistonjs/jobs'] = 'workspace:*'
    write('package.json', `${JSON.stringify(manifest, null, 2)}\n`)

    await run('g', 'model', 'Author', 'name:string:required', '--no-migration')
    await run('g', 'model', 'Editor', 'name:string:required', '--no-migration')

    const args = [
      'g',
      'scaffold',
      'BlogPost',
      'secret:string:hidden',
      'title:string:min=3',
      'status:string:required:default=draft',
      'body:text:required',
      'views:integer:default=0',
      'rating:float',
      'featured:boolean:default=false',
      'publishedAt:datetime',
      'author:references:required',
      'editor:references',
    ]

    const scaffold = await run(...args)

    await run('g', 'scaffold', 'Newsletter', 'body:text:max=5000')

    const resource = await run(
      'g',
      'resource',
      'People',
      'name:string:required',
    )

    const controller = await run(
      'g',
      'controller',
      'Dashboard',
      'index',
      'show',
      'monthlyReport',
      'new',
      'create',
      'edit',
      'update',
      'destroy',
    )

    const empty = await run('g', 'controller', 'MetadataController')

    const fetchFeedJob = await run(
      'g',
      'job',
      'FetchFeed',
      'feedId:integer:required',
      'url:string:max=500',
      'runAt:datetime:required',
      'checkedAt:datetime:default=2026-01-01T12:30:00Z',
    )

    const cleanupJob = await run('g', 'job', 'Cleanup')
    const failedJobs = await run('g', 'failed-jobs')
    const migrations = readdirSync(path.join(root, 'db/migrate'))

    const migration = migrations
      .filter((file) => file.endsWith('.sql'))
      .map((file) => readFileSync(path.join(root, 'db/migrate', file), 'utf8'))
      .join('\n')

    expect(migration).toMatch(/`status` text DEFAULT 'draft' NOT NULL/)

    expect(
      readFileSync(path.join(root, 'app/models/blog_post.ts'), 'utf8'),
    ).toContain("status: string().required().default('draft')")

    const generated = [
      scaffold,
      resource,
      controller,
      empty,
      fetchFeedJob,
      cleanupJob,
      failedJobs,
    ].flatMap((output) =>
      [...output.matchAll(/^\s*(?:create|route)\s+(\S+\.tsx?)\b/gm)].map(
        (match) => match[1],
      ),
    )

    expect(await run(...args)).not.toMatch(
      /^\s*(?:create|update|route|overwrite)\s/m,
    )

    expect(await run('g', 'failed-jobs')).not.toMatch(
      /^\s*(?:create|update|route|overwrite)\s/m,
    )

    expect(readdirSync(path.join(root, 'db/migrate'))).toEqual(migrations)

    const routes = readFileSync(path.join(root, 'config/routes.ts'), 'utf8')
    expect(routes).toContain('r.resources(PeopleController)')

    expect(routes).toContain(
      "r.get('/dashboard/monthly_report', DashboardController, 'monthlyReport')",
    )

    expect(routes).not.toContain('MetadataController')

    const formatPaths = [...new Set(generated)].filter(
      (file) => file !== undefined,
    )

    expect(formatPaths).toContain('app/controllers/blog_posts_controller.ts')
    expect(formatPaths).toContain('app/views/blog_posts/form.tsx')

    await check(path.join(repo, 'node_modules/prettier/bin/prettier.cjs'), [
      '--check',
      ...formatPaths,
    ])

    await run('db', 'migrate')

    write(
      'vitest.config.ts',
      `import { pistonTest } from '${path.join(cli, 'dist/vitest/index.js')}'\n\nexport default { plugins: [pistonTest()] }\n`,
    )

    write(
      'tsconfig.json',
      JSON.stringify({
        extends: '../../../../../examples/blog/tsconfig.json',
        include: [
          'app',
          'config',
          'test',
          'test/.piston/names.ts',
          '.piston/**/*',
        ],
      }),
    )

    write(
      'test/scaffold_test.ts',
      `import { expect, test } from 'vitest'

test('the scaffold shows fallbacks and keeps hidden values out of pages', async () => {
  const author = await AuthorFactory.create()
  const record = await BlogPostFactory.create({
    authorId: author.id,
    title: null,
    secret: 'Private example',
  })
  const url = '/blog_posts/' + record.id
  const index = await (await request.get('/blog_posts')).text()
  const show = await (await request.get(url)).text()
  const edit = await (await request.get(url + '/edit')).text()

  expect(index).toContain('Blog post #' + record.id)
  expect(show).toContain('<h1>Blog post #' + record.id + '</h1>')
  expect(index).not.toContain('Private example')
  expect(show).not.toContain('Private example')
  expect(edit).toContain('name="secret"')
  expect(edit).not.toContain('Private example')
  expect(edit).toMatch(/name="authorId"[^>]*type="number"/)
  expect(edit).toMatch(/name="editorId"[^>]*type="number"/)
  expect(edit).toMatch(/<textarea[^>]*name="body"/)
})

test('the status defaults when omitted and fails when cleared', async () => {
  const author = await AuthorFactory.create()
  const record = await BlogPost.create({ authorId: author.id, body: 'Body' })

  expect(record.status).toBe('draft')
  const page = await (await request.get('/blog_posts/new')).text()
  expect(page).toMatch(/name="status"[^>]*value="draft"/)

  const response = await request.post('/blog_posts', {
    authorId: author.id, body: 'Body', status: '',
  })
  await assertInvalid(response, 'status')
  expect(await BlogPost.count()).toBe(1)
})
`,
    )

    const tested = await check(
      path.join(cli, 'node_modules/vitest/vitest.mjs'),
      ['run'],
    )

    expect(tested).toMatch(/Test Files\s+14 passed \(14\)/)

    await check(path.join(cli, 'node_modules/typescript/bin/tsc'), [
      '--noEmit',
      '-p',
      root,
    ])

    await check(path.join(repo, 'node_modules/eslint/bin/eslint.js'), [
      '--no-ignore',
      '--max-warnings',
      '0',
      ...formatPaths,
    ])

    write(
      'vite.config.ts',
      `import { piston } from '${path.join(cli, 'dist/vite/index.js')}'\n\nexport default { plugins: [piston()] }\n`,
    )

    await check(path.join(cli, 'node_modules/vite/bin/vite.js'), ['build'])
  } finally {
    rmSync(root, { recursive: true })
  }
}, 120_000)
