import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { fixtures, runPiston } from './support/models-fixture.js'

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(fixtures, 'copy-cookies-'))
  const source = path.join(fixtures, 'storage')

  for (const entry of [
    'app',
    'config',
    'db',
    'package.json',
    'tsconfig.json',
    'vitest.config.ts',
  ]) {
    cpSync(path.join(source, entry), path.join(root, entry), {
      recursive: true,
    })
  }
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

test('cookies and safe headers work across JSX views, stored files, r.inside, channels and piston routes', async () => {
  writeFileSync(
    path.join(root, 'app/controllers/cookies_controller.ts'),
    `export class CookiesController extends ApplicationController {
  async page() {
    this.cookies.set('theme', 'dark', { expiresIn: '7 days' })
    await this.cookies.signed.set('session', 'user-1', { expiresIn: '7 days' })

    return this.render(InvoiceForm, { form: this.form(Invoice) })
  }

  async file() {
    this.cookies.set('download', 'pdf')
    const invoice = await Invoice.find(this.params.id)

    return invoice.pdf
  }

  async insideWrite() {
    await this.cookies.signed.set('gallery_session', 'g-9', {
      expiresIn: '1 day',
    })

    this.c.header('x-frame-options', 'DENY')

    return new Response('inside-ok')
  }

  async insideRead() {
    return {
      session: (await this.cookies.signed.get('gallery_session')) ?? null,
    }
  }
}
`,
  )

  writeFileSync(
    path.join(root, 'config/routes.ts'),
    `export default routes((r) => {
  r.use(publicFiles('/media'))

  r.get('/cookies/page', CookiesController, 'page')
  r.get('/cookies/file/:id', CookiesController, 'file')

  r.scope('/galleries/:gallery', (r) => {
    r.inside(
      Gallery,
      (c) => Gallery.findBy({ name: c.req.param('gallery') }),
      (r) => {
        r.channel('/photos/live', PhotoChannel)
        r.get('/cookies/write', CookiesController, 'insideWrite')
        r.get('/cookies/read', CookiesController, 'insideRead')
      },
    )
  })
})
`,
  )

  mkdirSync(path.join(root, 'test'))

  writeFileSync(
    path.join(root, 'test/cookies_headers_test.ts'),
    `import { exports } from 'cloudflare:workers'
import { expect, test } from 'vitest'

function expectSafeHeaders(
  response: Response,
  frameOptions = 'SAMEORIGIN',
): void {
  expect(response.headers.get('x-content-type-options')).toBe('nosniff')
  expect(response.headers.get('x-frame-options')).toBe(frameOptions)
  expect(response.headers.get('referrer-policy')).toBe(
    'strict-origin-when-cross-origin',
  )
  expect(response.headers.get('x-permitted-cross-domain-policies')).toBe('none')
  expect(response.headers.get('x-xss-protection')).toBe('0')
  expect(response.headers.get('strict-transport-security')).toBeNull()
  expect(response.headers.get('cross-origin-opener-policy')).toBeNull()
  expect(response.headers.get('cross-origin-resource-policy')).toBeNull()
}

test('JSX views, stored files, r.inside objects and channels keep cookies and safe headers', async () => {
  const page = await exports.default.fetch('https://app.test/cookies/page', {
    headers: { accept: 'text/html' },
  })

  expect(page.status).toBe(200)
  expectSafeHeaders(page)
  const pageCookies = page.headers.getSetCookie()
  expect(pageCookies).toHaveLength(2)
  expect(pageCookies[0]).toBe(
    'theme=dark; Max-Age=604800; Path=/; HttpOnly; Secure; SameSite=Lax',
  )
  expect(pageCookies[1]).toContain('session=')
  expect(pageCookies[1]).toContain('Secure')

  const invoice = await Invoice.create({
    number: '100',
    pdf: new File(['%PDF-1.4'], 'invoice.pdf', { type: 'application/pdf' }),
  })

  const file = await exports.default.fetch(
    \`https://app.test/cookies/file/\${invoice.id}\`,
  )

  expect(file.status).toBe(200)
  expect(await file.text()).toBe('%PDF-1.4')
  expectSafeHeaders(file)
  expect(file.headers.getSetCookie()).toEqual([
    'download=pdf; Path=/; HttpOnly; Secure; SameSite=Lax',
  ])

  await Gallery.create({ name: 'summer' })

  const insideWrite = await exports.default.fetch(
    'https://app.test/galleries/summer/cookies/write',
  )

  expect(insideWrite.status).toBe(200)
  expect(await insideWrite.text()).toBe('inside-ok')
  expectSafeHeaders(insideWrite, 'DENY')

  const [galleryCookie = ''] = insideWrite.headers.getSetCookie()
  const cookiePair = galleryCookie.split(';')[0] ?? ''

  const insideRead = await exports.default.fetch(
    'https://app.test/galleries/summer/cookies/read',
    { headers: { cookie: cookiePair } },
  )

  expect(insideRead.status).toBe(200)
  expectSafeHeaders(insideRead)
  expect(await insideRead.json()).toEqual({ session: 'g-9' })

  const upgrade = await exports.default.fetch(
    'https://app.test/galleries/summer/photos/live',
    { headers: { upgrade: 'websocket' } },
  )

  expect(upgrade.status).toBe(101)
  expectSafeHeaders(upgrade)
  expect(upgrade.webSocket).not.toBeNull()
  upgrade.webSocket?.accept()
  upgrade.webSocket?.close(1000)

  const missing = await exports.default.fetch('https://app.test/missing')
  expect(missing.status).toBe(404)
  expectSafeHeaders(missing)
})
`,
  )

  const routesResult = await runPiston(root, ['routes', '--json'])
  expect(routesResult.status, routesResult.stderr).toBe(0)

  expect(JSON.parse(routesResult.stdout)).toEqual([
    {
      method: 'GET',
      path: '/cookies/page',
      controller: 'CookiesController',
      action: 'page',
    },
    {
      method: 'GET',
      path: '/cookies/file/:id',
      controller: 'CookiesController',
      action: 'file',
    },
    {
      method: 'GET',
      path: '/galleries/:gallery/photos/live',
      handler: 'PhotoChannel',
    },
    {
      method: 'GET',
      path: '/galleries/:gallery/cookies/write',
      controller: 'CookiesController',
      action: 'insideWrite',
    },
    {
      method: 'GET',
      path: '/galleries/:gallery/cookies/read',
      controller: 'CookiesController',
      action: 'insideRead',
    },
  ])

  const testResult = await runPiston(root, [
    'test',
    'test/cookies_headers_test.ts',
  ])

  expect(testResult.status, testResult.stdout + testResult.stderr).toBe(0)
})
