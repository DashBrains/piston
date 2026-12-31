import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import {
  type PreviewServer,
  type ViteDevServer,
  createBuilder,
  createServer,
  preview,
} from 'vite'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { piston } from '../src/vite/index.js'

const fixtures = path.join(import.meta.dirname, 'fixtures')
let root = ''
let server: ViteDevServer | PreviewServer | undefined

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-views-'))

  for (const entry of ['app', 'config', 'package.json', 'tsconfig.json']) {
    cpSync(path.join(fixtures, 'views', entry), path.join(root, entry), {
      recursive: true,
    })
  }
})

afterEach(async () => {
  await server?.close()
  server = undefined
  rmSync(root, { recursive: true })
})

function settings() {
  return {
    root,
    configFile: false as const,
    logLevel: 'silent' as const,
    plugins: [piston()],
  }
}

async function build(): Promise<void> {
  const builder = await createBuilder(settings())
  await builder.buildApp()
}

async function request(): Promise<Response> {
  const url = server?.resolvedUrls?.local[0]

  if (url === undefined) throw new Error('The server is not listening.')

  return fetch(url)
}

async function expectPage(text: string): Promise<void> {
  const response = await request()

  expect(response.status).toBe(202)
  expect(await response.text()).toContain(text)
}

test('the production build reads the JSX settings and renders a page', async () => {
  await build()
  server = await preview({ ...settings(), preview: { port: 0 } })

  await expectPage('<title>Posts</title>')
})

test('development reads the JSX settings and picks up added and removed views', async () => {
  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = dev
  await dev.listen()

  await expectPage('<title>Posts</title>')

  const form = path.join(root, 'app/views/posts/form.tsx')
  const notice = path.join(root, 'app/views/posts/notice.tsx')
  const original = readFileSync(form, 'utf8')

  writeFileSync(
    notice,
    'export const PostsNotice = () => <aside>Notice</aside>',
  )

  writeFileSync(
    form,
    original.replace(
      '<p>{post.title}</p>',
      '<><p>{post.title}</p><PostsNotice /></>',
    ),
  )

  await vi.waitFor(() => expectPage('<aside>Notice</aside>'), {
    timeout: 10_000,
  })

  rmSync(notice)

  await vi.waitFor(async () => expect((await request()).status).toBe(500), {
    timeout: 10_000,
  })

  writeFileSync(form, original)

  await vi.waitFor(() => expectPage('<title>Posts</title>'), {
    timeout: 10_000,
  })
})

test.each([
  ['another name', 'export const Form = () => <p>Form</p>'],
  [
    'a default export',
    'export default function PostsForm() { return <p>Form</p> }',
  ],
])('the build rejects a view with %s', async (_, code) => {
  writeFileSync(path.join(root, 'app/views/posts/form.tsx'), code)

  await expect(build()).rejects.toThrow(
    'app/views/posts/form.tsx must export a view named PostsForm',
  )
})

test('the build rejects two view files with the same autoload name', async () => {
  writeFileSync(
    path.join(root, 'app/views/posts_form.tsx'),
    'export const PostsForm = () => <p>Duplicate</p>',
  )

  await expect(build()).rejects.toThrow(
    'app/views/posts/form.tsx and app/views/posts_form.tsx would both hold a view named PostsForm',
  )
})

test('public stylesheets keep quoted selectors in dev and in a production build', async () => {
  const css = '[aria-invalid="true"] { outline: 2px solid #b00020; }\n'
  mkdirSync(path.join(root, 'public'), { recursive: true })
  writeFileSync(path.join(root, 'public/styles.css'), css)

  const checkStylesheet = async (): Promise<void> => {
    const url = server?.resolvedUrls?.local[0]

    if (url === undefined) throw new Error('The server is not listening.')

    const response = await fetch(new URL('/styles.css', url))

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toContain('text/css')
    expect(await response.text()).toBe(css)
  }

  const dev = await createServer({ ...settings(), server: { port: 0 } })
  server = dev
  await dev.listen()
  await checkStylesheet()
  await dev.close()
  server = undefined

  await build()
  server = await preview({ ...settings(), preview: { port: 0 } })
  await checkStylesheet()
})
