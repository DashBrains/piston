import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { text } from 'node:stream/consumers'
import { pathToFileURL } from 'node:url'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyModelsFixture } from '../support/models-fixture.js'

const files = ['app/forms/login_form.ts', 'test/forms/login_form_test.ts']
const original = '// Keep this example.\n'

const bin = pathToFileURL(
  path.join(import.meta.dirname, '../../bin/piston.js'),
).href

let root = ''

beforeEach(() => {
  root = copyModelsFixture()

  for (const file of files) {
    const target = path.join(root, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, original)
  }
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

async function answer(...answers: string[]) {
  // Run the actual readline terminal over pipes so CI can send key presses.
  const script = `
    Object.defineProperty(process.stdin, 'isTTY', { value: true })
    Object.defineProperty(process.stdout, 'isTTY', { value: true })
    await import(${JSON.stringify(bin)})
  `

  const child = spawn(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      script,
      'piston',
      'g',
      'form',
      'Login',
      'email:string:required',
    ],
    { cwd: root, env: { ...process.env, NO_COLOR: '1' }, timeout: 8_000 },
  )

  let stdout = ''
  let prompts = 0

  child.stdout.setEncoding('utf8')

  child.stdout.on('data', (chunk: string) => {
    stdout += chunk

    const count = [...stdout.matchAll(/Overwrite\?/g)].length

    if (count <= prompts) return

    const next = answers[prompts]
    prompts = count

    if (next !== undefined) child.stdin.write(next)
  })

  const [stderr, [status]] = await Promise.all([
    text(child.stderr),
    once(child, 'close') as Promise<[number | null]>,
  ])

  return {
    stdout,
    stderr,
    status,
    prompts,
    contents: files.map((file) => readFileSync(path.join(root, file), 'utf8')),
  }
}

test('yes replaces one file and no keeps the next', async () => {
  const result = await answer('y\n', 'no\n')

  expect(result).toMatchObject({
    status: 0,
    stderr: '',
    prompts: 2,
    contents: [expect.stringContaining('export class LoginForm'), original],
  })
})

test('all replaces remaining files without asking again', async () => {
  const result = await answer('all\n')

  expect(result).toMatchObject({
    status: 0,
    stderr: '',
    prompts: 1,
    contents: [
      expect.stringContaining('export class LoginForm'),
      expect.stringContaining('LoginForm accepts its fields'),
    ],
  })
})

test('diff prints the proposed edit, an unknown answer retries, and quit keeps both files', async () => {
  const result = await answer('d\n', '?\n', 'q\n')

  expect(result).toMatchObject({
    status: 1,
    prompts: 3,
    stderr: expect.stringContaining('Piston wrote no files.'),
    contents: [original, original],
  })

  expect(result.stdout).toContain('-// Keep this example.')
  expect(result.stdout).toContain('+export class LoginForm')
})

test('Ctrl-C keeps both files after an earlier approval', async () => {
  const result = await answer('yes\n', '\x03')

  expect(result).toMatchObject({
    status: 1,
    prompts: 2,
    stderr: expect.stringContaining('Piston wrote no files.'),
    contents: [original, original],
  })
})
