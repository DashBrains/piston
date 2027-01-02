import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { buildWindowsCommand } from '../src/exec.js'
import {
  assertLocalPackagesBuilt,
  findLocalWorkspace,
  publishedDependencies,
} from '../src/local.js'
import { deriveWorkerName, resolveTarget } from '../src/name.js'
import { quoteShellPath } from '../src/package-manager.js'
import { renderFiles } from '../src/template.js'
import { readVersions } from '../src/versions.js'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()

    if (dir !== undefined) rmSync(dir, { recursive: true, force: true })
  }
})

function makeTempDir(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'create-piston-helpers-'))
  tempDirs.push(dir)

  return dir
}

describe('name, version, template and Windows helpers', () => {
  test.each([
    ['my-app', 'my-app', 'my-app'],
    ['MyApp', 'myapp', 'myapp'],
    ['@acme/blog', '@acme/blog', 'acme-blog'],
    ['my_app.v2', 'my_app.v2', 'my-app-v2'],
    ['my folder/my-app', 'my-app', 'my-app'],
    ['.', 'existing-empty', 'existing-empty'],
  ])(
    'resolves valid directory %s to package %s and Worker %s',
    (input, expectedPackage, expectedWorker) => {
      const cwd = path.join(makeTempDir(), 'existing-empty')
      const target = resolveTarget(input, cwd)
      expect(target.packageName).toBe(expectedPackage)
      expect(target.workerName).toBe(expectedWorker)
    },
  )

  test('derives valid Worker names up to 63 characters without trailing hyphens', () => {
    expect(deriveWorkerName('@acme/my_app.v2')).toBe('acme-my-app-v2')
    expect(deriveWorkerName('my-app-')).toBe('my-app')
    expect(deriveWorkerName('a'.repeat(70))).toBe('a'.repeat(63))
    expect(deriveWorkerName(`${'a'.repeat(62)}.b`)).toBe('a'.repeat(62))
  })

  test.each([
    '',
    '.hidden',
    '_private',
    'my app',
    'node_modules',
    '..',
    '@acme/bad name',
  ])('rejects invalid directory %j', (badName) => {
    expect(() => resolveTarget(badName, makeTempDir())).toThrow()
  })

  test('renders published and ESLint templates and checks built local packages', () => {
    const versions = readVersions()
    expect(findLocalWorkspace('0.2.0')).toBeUndefined()

    const secretKey = randomBytes(32).toString('hex')

    const files = renderFiles({
      packageName: 'blog',
      workerName: 'blog',
      secretKey,
      piston: publishedDependencies('0.2.0'),
      peers: versions.peers,
      eslint: true,
      local: false,
      pnpmWorkspace: false,
    })

    const paths = files.map((file) => file.path)
    expect(paths).toContain('cloudflare.config.ts')
    expect(paths).toContain('.dev.vars')
    expect(paths).toContain('.dev.vars.example')
    expect(paths).toContain('app/jobs/application_job.ts')
    expect(paths).toContain('app/objects/application_object.ts')
    expect(paths).toContain('eslint.config.mjs')
    expect(paths).not.toContain('pnpm-workspace.yaml')

    const cloudflareConfig = files.find(
      (file) => file.path === 'cloudflare.config.ts',
    )

    expect(cloudflareConfig?.content).toContain("name: 'blog'")
    expect(cloudflareConfig?.content).toContain('SECRET_KEY: bindings.secret()')

    const devVars = files.find((file) => file.path === '.dev.vars')
    expect(devVars?.content).toBe(`SECRET_KEY=${secretKey}\n`)
    expect(devVars?.mode).toBe(0o600)

    const devVarsExample = files.find(
      (file) => file.path === '.dev.vars.example',
    )

    expect(devVarsExample?.content).toContain('openssl rand -hex 32')
    expect(devVarsExample?.content).toContain('SECRET_KEY=')

    const manifest = JSON.parse(
      files.find((file) => file.path === 'package.json')?.content ?? '{}',
    ) as {
      scripts: Record<string, string>
      dependencies: Record<string, string>
    }

    expect(manifest.scripts.lint).toBe('piston types && eslint .')
    expect(manifest.dependencies['@pistonjs/core']).toBe('^0.2.0')
    expect(manifest.dependencies['@pistonjs/jobs']).toBe('^0.2.0')
    expect(manifest.dependencies['@pistonjs/objects']).toBe('^0.2.0')
    expect(manifest.dependencies['@pistonjs/storage']).toBe('^0.2.0')

    expect(
      files.find((file) => file.path === '.gitignore')?.content,
    ).not.toContain('.piston-local/')

    const unbuilt = makeTempDir()

    for (const pkg of [
      'core',
      'database',
      'jobs',
      'objects',
      'storage',
      'cli',
    ]) {
      mkdirSync(path.join(unbuilt, 'packages', pkg), { recursive: true })
      writeFileSync(path.join(unbuilt, 'packages', pkg, 'package.json'), '')
    }

    expect(() => assertLocalPackagesBuilt(unbuilt)).toThrow(
      'pnpm build:packages',
    )
  })

  test('formats Windows shell commands and quotes paths with spaces', () => {
    expect(buildWindowsCommand('npm', ['install'])).toBe('npm install')

    expect(
      buildWindowsCommand('pnpm', [
        'pack',
        '--out',
        'C:\\Users\\Jane Doe\\core.tgz',
      ]),
    ).toBe('pnpm pack --out "C:\\Users\\Jane Doe\\core.tgz"')

    expect(buildWindowsCommand('pnpm', ['pack', '--out', 'C:\\a%TMP%b'])).toBe(
      'pnpm pack --out "C:\\a"^%"TMP"^%"b"',
    )

    expect(quoteShellPath('my-app')).toBe('my-app')
    expect(quoteShellPath('my folder/my-app')).toBe('"my folder/my-app"')
  })
})
