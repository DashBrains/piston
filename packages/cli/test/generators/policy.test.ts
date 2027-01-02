import { existsSync, readFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyAuthFixture, writeAuthFixture } from '../support/auth-fixture.js'
import { runPiston } from '../support/models-fixture.js'

const basePath = 'app/policies/application_policy.ts'
const policyPath = 'app/policies/blog_post_policy.ts'
const testPath = 'test/policies/blog_post_policy_test.ts'

let root = ''

beforeEach(() => {
  root = copyAuthFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function run(...args: string[]) {
  return runPiston(root, args)
}

function write(file: string, content: string): void {
  writeAuthFixture(root, file, content)
}

test('policy help names the model argument and missing models leave no files', async () => {
  expect((await run('generate', 'policy', '--help')).stdout).toContain(
    'piston generate policy <model> [--force | --skip] [--dry-run]',
  )

  expect(await run('generate', 'policy', 'BlogPost')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining(
      'No model named BlogPost exists in app/models/',
    ),
  })

  write(
    'app/models/blog_post.ts',
    'export class BlogPost extends ApplicationModel.fields({}) {}\n',
  )

  expect(await run('generate', 'policy', 'blog_post')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('Run piston generate auth first.'),
  })

  expect(existsSync(path.join(root, 'app/policies'))).toBe(false)
})

test('reads ownership from the model and preserves a custom base policy', async () => {
  expect(
    await run('generate', 'model', 'User', '--no-migration'),
  ).toMatchObject({ status: 0 })

  expect(
    await run('generate', 'model', 'BlogPost', '--no-migration'),
  ).toMatchObject({ status: 0 })

  write(
    'app/models/blog_post.ts',
    `import { belongsTo as parent } from '@pistonjs/database'

export class BlogPost extends ApplicationModel.fields({
  author: parent(() => User),
}) {}
`,
  )

  const preview = await run('g', 'policy', 'blog_post', '--dry-run')
  expect(preview).toMatchObject({ status: 0, stderr: '' })
  expect(preview.stdout).toContain(`create  ${basePath}`)
  expect(preview.stdout).toContain(`create  ${policyPath}`)
  expect(preview.stdout).toContain(`create  ${testPath}`)
  expect(existsSync(path.join(root, policyPath))).toBe(false)
  expect(existsSync(path.join(root, '.piston'))).toBe(false)

  expect(await run('g', 'policy', 'BlogPost')).toMatchObject({
    status: 0,
    stderr: '',
  })

  expect(read(basePath)).toContain(
    'abstract class ApplicationPolicy extends Policy<User>',
  )

  expect(read(policyPath)).toContain('record.authorId === this.user.id')

  expect(read(testPath)).toContain(
    'BlogPostFactory.create({ authorId: user.id })',
  )

  expect(read(testPath)).toContain(
    'expect(otherPolicy.destroy(record)).toBe(false)',
  )

  expect((await run('g', 'policy', 'BlogPost')).stdout).toContain(
    `identical  ${policyPath}`,
  )

  const customBase = `${read(basePath)}// Shared policy rules belong here.\n`
  write(basePath, customBase)
  write(policyPath, '// An unfinished policy\n')

  expect(await run('g', 'policy', 'BlogPost')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining(
      `These files already exist with different contents: ${policyPath}`,
    ),
  })

  expect(await run('g', 'policy', 'BlogPost', '--skip')).toMatchObject({
    status: 0,
    stdout: expect.stringContaining(`skip  ${policyPath}`),
  })

  expect(read(policyPath)).toBe('// An unfinished policy\n')

  expect(await run('g', 'policy', 'BlogPost', '--force')).toMatchObject({
    status: 0,
    stdout: expect.stringContaining(`overwrite  ${policyPath}`),
  })

  expect(read(basePath)).toBe(customBase)
  expect(read(policyPath)).toContain('record.authorId === this.user.id')
})

test('more than one User association generates rules that deny by default', async () => {
  expect(
    await run('generate', 'model', 'User', '--no-migration'),
  ).toMatchObject({ status: 0 })

  expect(
    await run(
      'generate',
      'model',
      'BlogPost',
      'author:references=User',
      'editor:references=User',
      '--no-migration',
    ),
  ).toMatchObject({ status: 0 })

  expect(await run('generate', 'policy', 'BlogPost')).toMatchObject({
    status: 0,
    stderr: '',
  })

  expect(read(policyPath).match(/return false/g)).toHaveLength(3)
  expect(read(testPath)).toContain('BlogPostFactory.create()')
  expect(read(testPath)).toContain('expect(policy.create()).toBe(false)')
})

test('a user who belongs to another user is not owned by that user', async () => {
  expect(
    await run('generate', 'model', 'User', '--no-migration'),
  ).toMatchObject({ status: 0 })

  write(
    'app/models/user.ts',
    `export class User extends ApplicationModel.fields({
  invitedBy: belongsTo((): typeof Model => User),
}) {}
`,
  )

  expect(await run('generate', 'policy', 'User')).toMatchObject({
    status: 0,
    stderr: '',
  })

  expect(
    read('app/policies/user_policy.ts').match(/return false/g),
  ).toHaveLength(3)
})
