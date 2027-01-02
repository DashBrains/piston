import { type PistonDependencies, localTarballsDirectory } from './local.js'
import { type PeerVersions } from './versions.js'

export interface TemplateOptions {
  readonly packageName: string
  readonly workerName: string
  readonly secretKey: string
  readonly piston: PistonDependencies
  readonly peers: PeerVersions
  readonly eslint: boolean
  readonly local: boolean
  readonly pnpmWorkspace: boolean
}

export interface TemplateFile {
  readonly path: string
  readonly content: string
  readonly mode?: number
}

/** Renders every file for a new Piston application. */
export function renderFiles(options: TemplateOptions): readonly TemplateFile[] {
  const files: TemplateFile[] = [
    { path: 'package.json', content: renderPackageJson(options) },
    { path: '.gitignore', content: renderGitignore(options.local) },
    {
      path: '.dev.vars',
      content: `SECRET_KEY=${options.secretKey}\n`,
      mode: 0o600,
    },
    { path: '.dev.vars.example', content: devVarsExample },
    {
      path: 'cloudflare.config.ts',
      content: renderCloudflareConfig(options.workerName),
    },
    { path: 'tsconfig.json', content: tsconfigJson },
    { path: 'test/tsconfig.json', content: testTsconfigJson },
    { path: 'vite.config.ts', content: viteConfigTs },
    { path: 'vitest.config.ts', content: vitestConfigTs },
    { path: 'config/routes.ts', content: routesTs },
    {
      path: 'app/controllers/application_controller.ts',
      content: applicationControllerTs,
    },
    { path: 'app/controllers/home_controller.ts', content: homeControllerTs },
    { path: 'app/jobs/application_job.ts', content: applicationJobTs },
    { path: 'app/models/application_model.ts', content: applicationModelTs },
    { path: 'app/objects/application_object.ts', content: applicationObjectTs },
    {
      path: 'app/views/application_layout.tsx',
      content: applicationLayoutTsx,
    },
    { path: 'app/views/home/index.tsx', content: homeIndexTsx },
    { path: 'db/seeds.ts', content: seedsTs },
    {
      path: 'test/controllers/home_controller_test.ts',
      content: homeControllerTestTs,
    },
  ]

  if (options.pnpmWorkspace) {
    files.push({ path: 'pnpm-workspace.yaml', content: pnpmWorkspaceYaml })
  }

  if (options.eslint) {
    files.push({ path: 'eslint.config.mjs', content: eslintConfigMjs })
  }

  return files
}

function renderPackageJson(options: TemplateOptions): string {
  const { packageName, piston, peers, eslint } = options

  const scripts: Record<string, string> = {
    dev: 'piston dev',
    build: 'vite build',
    preview: 'vite preview',
    test: 'piston test',
    typecheck: 'piston types && tsc --noEmit && tsc --noEmit -p test',
    ...(eslint && { lint: 'piston types && eslint .' }),
    routes: 'piston routes',
    'db:migrate': 'piston db migrate',
    'db:seed': 'piston db seed',
    'db:reset': 'piston db reset',
  }

  const dependencies = sortObject({
    '@pistonjs/core': piston.core,
    '@pistonjs/database': piston.database,
    '@pistonjs/jobs': piston.jobs,
    '@pistonjs/objects': piston.objects,
    '@pistonjs/storage': piston.storage,
    'drizzle-orm': peers['drizzle-orm'],
    hono: peers.hono,
    zod: peers.zod,
  })

  const devDependencies = sortObject({
    '@pistonjs/cli': piston.cli,
    cf: peers.cf,
    typescript: peers.typescript,
    vite: peers.vite,
    vitest: peers.vitest,
    ...(eslint && {
      '@eslint/js': peers['@eslint/js'],
      eslint: peers.eslint,
      'typescript-eslint': peers['typescript-eslint'],
    }),
  })

  const manifest = {
    name: packageName,
    private: true,
    type: 'module',
    scripts,
    dependencies,
    devDependencies,
  }

  return `${JSON.stringify(manifest, null, 2)}\n`
}

function sortObject(
  entries: Readonly<Record<string, string>>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)),
  )
}

function renderGitignore(local: boolean): string {
  const lines = [
    'node_modules/',
    'dist/',
    '.piston/',
    ...(local ? [`${localTarballsDirectory}/`] : []),
    '.cloudflare/',
    '.wrangler/',
    '.dev.vars',
    '.dev.vars.*',
    '!.dev.vars.example',
    '.env',
    '.env.*',
    '!.env.example',
    '*.log',
    '.DS_Store',
    '',
  ]

  return lines.join('\n')
}

function renderCloudflareConfig(workerName: string): string {
  return `import { bindings, defineWorker } from '@pistonjs/cli/config'

export default {
  worker: defineWorker({
    name: '${workerName}',
    env: {
      SECRET_KEY: bindings.secret(),
    },
  }),
}
`
}

const devVarsExample = `# Copy this file to .dev.vars for local development.
# Generate a random SECRET_KEY with: openssl rand -hex 32
SECRET_KEY=
`

const tsconfigJson = `{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "target": "ES2024",
    "lib": ["ES2024"],
    "jsx": "react-jsx",
    "jsxImportSource": "hono/jsx",
    "module": "Preserve",
    "moduleDetection": "force",
    "isolatedModules": true,
    "skipLibCheck": true,
    "types": []
  },
  "include": [
    "app",
    "config",
    "db",
    "lib",
    "cloudflare.config.ts",
    "*.d.ts",
    ".piston/**/*"
  ]
}
`

const testTsconfigJson = `{
  "extends": "../tsconfig.json",
  "include": [
    "./**/*",
    ".piston/names.ts",
    "../.piston/**/*",
    "../lib",
    "../*.d.ts",
    "../app/**/*.d.ts",
    "../config/**/*.d.ts",
    "../db/**/*.d.ts"
  ]
}
`

const viteConfigTs = `import { piston } from '@pistonjs/cli/vite'

export default { plugins: [piston()] }
`

const vitestConfigTs = `import { pistonTest } from '@pistonjs/cli/vitest'

export default { plugins: [pistonTest()] }
`

const routesTs = `export default routes((r) => {
  r.root(HomeController, 'index')
})
`

const applicationControllerTs = `export class ApplicationController extends Controller {
  static layout: typeof Controller.layout = ApplicationLayout
}
`

const homeControllerTs = `export class HomeController extends ApplicationController {
  index() {
    return this.render(HomeIndex)
  }
}
`

const applicationJobTs = `export class ApplicationJob extends Job {}
`

const applicationModelTs = `export abstract class ApplicationModel extends Model {}
`

const applicationObjectTs = `export class ApplicationObject extends DurableObject {}
`

const applicationLayoutTsx = `import { type Child } from 'hono/jsx'

export function ApplicationLayout({ children }: { children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <style>{\`
          body { font: 1rem/1.5 system-ui, sans-serif; max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
          code { font-family: ui-monospace, monospace; }
        \`}</style>
      </head>
      <body>
        <main>{children}</main>
      </body>
    </html>
  )
}
`

const homeIndexTsx = `export function HomeIndex() {
  return (
    <>
      <title>Piston</title>
      <h1>Welcome to Piston</h1>
      <p>
        Edit <code>app/views/home/index.tsx</code> to change this page.
      </p>
      <p>
        <a href="https://piston-henna.vercel.app/docs">
          Read the documentation
        </a>
      </p>
    </>
  )
}
`

const seedsTs = `// Add starting records for development here, then run \`piston db seed\`.
`

const homeControllerTestTs = `import { expect, test } from 'vitest'

test('GET / renders the home page', async () => {
  const response = await request.get('/')
  const page = await response.text()

  expect(response.status).toBe(200)
  expect(response.headers.get('content-type')).toBe(
    'text/html; charset=UTF-8',
  )
  expect(page).toContain('<h1>Welcome to Piston</h1>')
  expect(page).toContain('https://piston-henna.vercel.app/docs')
})
`

const pnpmWorkspaceYaml = `# pnpm blocks dependency build scripts by default; esbuild and workerd need
# them to install their platform binaries for Vite and Cloudflare Workers.
allowBuilds:
  esbuild: true
  workerd: true
`

const eslintConfigMjs = `import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default [
  {
    ignores: ['dist/**', '.piston/**', '.cloudflare/**', '.wrangler/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Piston autoloads application classes, views and framework names, so they
    // are used without imports. TypeScript checks every name through
    // .piston/names.ts. If you add eslint-plugin-react later, also turn off
    // react/jsx-no-undef for app/views/**/*.tsx.
    files: ['{app,config,db,test}/**/*.{ts,tsx}'],
    languageOptions: { parserOptions: { projectService: true } },
    rules: {
      'no-undef': 'off',
      // A forgotten await can skip a permission check or lose an error.
      '@typescript-eslint/no-floating-promises': 'error',
    },
  },
]
`
