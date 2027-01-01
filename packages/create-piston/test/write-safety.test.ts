import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Writable } from 'node:stream'
import { afterEach, expect, test } from 'vitest'
import { run } from '../src/index.js'
import { resolveTarget } from '../src/name.js'
import { writeApplicationFiles } from '../src/target-fs.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()

    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'create-piston-safety-'))
  tempDirs.push(dir)

  return dir
}

function sink(): Writable {
  return new Writable({
    write(_chunk, _encoding, callback) {
      callback()
    },
  })
}

test('never deletes or replaces existing files or dangling symlinks on error or collision', async () => {
  const cwd = makeTempDir()
  const takenDir = path.join(cwd, 'taken')
  mkdirSync(takenDir)
  writeFileSync(path.join(takenDir, 'notes.txt'), 'keep me\n')
  writeFileSync(path.join(cwd, 'plain-file'), 'file contents\n')
  symlinkSync(path.join(cwd, 'missing'), path.join(cwd, 'dangling-target'))

  for (const target of ['taken', 'plain-file', 'dangling-target']) {
    const code = await run([target, '--yes', '--no-install', '--no-git'], {
      cwd,
      stdout: sink(),
      stderr: sink(),
    })

    expect(code).toBe(1)
  }

  expect(readFileSync(path.join(takenDir, 'notes.txt'), 'utf8')).toBe(
    'keep me\n',
  )

  expect(readFileSync(path.join(cwd, 'plain-file'), 'utf8')).toBe(
    'file contents\n',
  )

  expect(lstatSync(path.join(cwd, 'dangling-target')).isSymbolicLink()).toBe(
    true,
  )

  const racedDir = path.join(cwd, 'raced')
  mkdirSync(racedDir)

  const failedPackCode = await run(
    ['raced', '--yes', '--no-install', '--no-git'],
    {
      cwd,
      stdout: sink(),
      stderr: sink(),
      async runCommand(command, args) {
        if (command === 'pnpm' && args[0] === 'pack') {
          writeFileSync(path.join(racedDir, 'other.txt'), 'do not delete\n')

          return { exitCode: 1, stderr: 'pack failed' }
        }

        return { exitCode: 0, stderr: '' }
      },
    },
  )

  expect(failedPackCode).toBe(1)

  expect(readFileSync(path.join(racedDir, 'other.txt'), 'utf8')).toBe(
    'do not delete\n',
  )

  const midDir = path.join(cwd, 'mid-write')
  mkdirSync(midDir)
  writeFileSync(path.join(midDir, 'second.txt'), 'preexisting\n')
  symlinkSync(path.join(cwd, 'missing'), path.join(midDir, 'dangling.txt'))

  expect(() =>
    writeApplicationFiles(
      resolveTarget('mid-write', cwd),
      [
        { path: 'first.txt', content: 'written' },
        { path: 'second.txt', content: 'overwrite' },
      ],
      [],
    ),
  ).toThrow('Partial files may remain in "mid-write"')

  expect(readFileSync(path.join(midDir, 'first.txt'), 'utf8')).toBe('written')

  expect(readFileSync(path.join(midDir, 'second.txt'), 'utf8')).toBe(
    'preexisting\n',
  )

  expect(() =>
    writeApplicationFiles(
      resolveTarget('mid-write', cwd),
      [{ path: 'dangling.txt', content: 'overwrite' }],
      [],
    ),
  ).toThrow('file already exists')

  expect(lstatSync(path.join(midDir, 'dangling.txt')).isSymbolicLink()).toBe(
    true,
  )

  expect(existsSync(path.join(cwd, 'missing'))).toBe(false)

  const modeDir = path.join(cwd, 'restricted')

  writeApplicationFiles(
    resolveTarget('restricted', cwd),
    [{ path: '.dev.vars', content: 'SECRET_KEY=value\n', mode: 0o600 }],
    [],
  )

  if (process.platform !== 'win32') {
    expect(statSync(path.join(modeDir, '.dev.vars')).mode & 0o777).toBe(0o600)
  }
})
