import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fixtures } from './models-fixture.js'

export function writeAuthFixture(
  root: string,
  file: string,
  contents: string,
): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents)
}

export function copyAuthFixture(): string {
  const root = mkdtempSync(path.join(fixtures, 'copy-auth-'))

  cpSync(
    path.join(fixtures, 'models/package.json'),
    path.join(root, 'package.json'),
  )

  writeAuthFixture(
    root,
    'tsconfig.json',
    JSON.stringify({
      extends: '../../../../../examples/blog/tsconfig.json',
      include: ['app', 'config', 'cloudflare.config.ts', '.piston/**/*'],
    }),
  )

  writeAuthFixture(
    root,
    'app/models/application_model.ts',
    'export class ApplicationModel extends Model {}\n',
  )

  writeAuthFixture(
    root,
    'app/controllers/application_controller.ts',
    'export class ApplicationController extends Controller {}\n',
  )

  writeAuthFixture(
    root,
    'app/controllers/home_controller.ts',
    `export class HomeController extends ApplicationController {
  index() {
    return { page: 'home' }
  }
}
`,
  )

  writeAuthFixture(
    root,
    'config/routes.ts',
    `export default routes((r) => {
  r.root(HomeController, 'index')
})
`,
  )

  return root
}
