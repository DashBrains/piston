import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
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

function write(file: string, content: string): void {
  const target = path.join(root, file)
  mkdirSync(path.dirname(target), { recursive: true })
  writeFileSync(target, content)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

const model = 'app/models/blog_post.ts'
const modelTest = 'test/models/blog_post_test.ts'
const factory = 'test/factories/blog_post_factory.ts'

function has(file: string): boolean {
  return existsSync(path.join(root, file))
}

test('uses the application Prettier config, EditorConfig and ignore file', async () => {
  write('.prettierrc.json', '{"semi":true,"singleQuote":false}')

  write(
    '.editorconfig',
    'root = true\n[*]\nindent_style = space\nindent_size = 4\n',
  )

  write('.prettierignore', 'test/factories/\n')
  const args = ['g', 'model', 'BlogPost', 'title:string', '--no-migration']

  const preview = await run(...args, '--dry-run')
  expect(preview.status).toBe(0)
  expect(has(model)).toBe(false)
  expect(await run(...args)).toEqual(preview)
  expect(read(model)).toContain('\n    title: string(),')
  expect(read(modelTest)).toContain('import { expect, test } from "vitest";')
  expect(read(factory)).toContain('  title: `BlogPost ${index}`,')

  expect((await run(...args)).stdout).toContain(`identical  ${model}`)
})

test('a broken application Prettier config stops the plan before writing', async () => {
  const routes = read('config/routes.ts')
  write('.prettierrc.json', 'invalid json')

  expect(await run('g', 'scaffold', 'BlogPost')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('Prettier'),
  })

  expect(read('config/routes.ts')).toBe(routes)
  expect(has(model)).toBe(false)
  expect(has('db')).toBe(false)
})

test.each([
  [
    'formatted',
    "export default routes((r) => r.root(HomeController, 'index'))\n",
  ],
  ['custom', 'export  default routes((r)=>r.root(HomeController, "index"))\n'],
])(
  'formats a route edit according to its %s starting text',
  async (style, source) => {
    const file = 'config/routes.ts'
    write(file, source)

    const args = [
      'g',
      'controller',
      'BillingStatus',
      'veryLongMonthlyAccountSummaryReportForStakeholders',
    ]

    const result = await run(...args)

    expect(result.status).toBe(0)

    const text = read(file)
    const prefix = source.slice(0, source.indexOf('=>') + 2)

    expect(text).toContain(prefix)
    expect(text).toContain('r.get(')

    if (style === 'formatted') {
      expect(text).toContain(
        "r.get(\n    '/billing_status/very_long_monthly_account_summary_report_for_stakeholders',",
      )
    } else {
      expect(text).toContain('r.root(HomeController, "index")')

      expect(text).toContain(
        "r.get('/billing_status/very_long_monthly_account_summary_report_for_stakeholders',",
      )
    }

    expect((await run(...args)).stdout).toContain(`identical  ${file}`)
  },
)

test('writes template text when the application has no Prettier', async () => {
  const application = mkdtempSync(path.join(tmpdir(), 'piston-generator-'))

  try {
    writeFileSync(
      path.join(application, 'package.json'),
      '{ "dependencies": { "@pistonjs/core": "workspace:*" } }',
    )

    writeFileSync(path.join(application, '.prettierrc.json'), 'invalid json')

    const result = await runPiston(application, [
      'g',
      'error',
      'LimitReached',
      '--status',
      '429',
    ])

    expect(result).toMatchObject({ status: 0, stderr: '' })

    expect(
      readFileSync(
        path.join(application, 'app/errors/limit_reached.ts'),
        'utf8',
      ),
    ).toBe(
      'export class LimitReached extends ApplicationError {\n  static status = 429\n}\n',
    )
  } finally {
    rmSync(application, { recursive: true })
  }
})
