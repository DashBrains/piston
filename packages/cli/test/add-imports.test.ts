import { parseSync } from 'vite'
import { expect, test } from 'vitest'
import { namesFor } from '../src/autoload/piston-names.js'
import { addImports } from '../src/autoload/add-imports.js'

const pistonNames = namesFor(new Set(['@pistonjs/core']))

const classes = new Map([
  ['Post', 'app/models/post.ts'],
  ['User', 'app/models/user.ts'],
  ['PostsForm', 'app/views/posts/form.tsx'],
])

function imports(code: string, path = 'app/models/file.ts'): string {
  const { program } = parseSync(path, code)

  const output = addImports(
    { path, code, program },
    '/blog',
    classes,
    pistonNames,
  ).code

  return output.slice(0, output.indexOf(code)).trimEnd()
}

const fromItsFile = 'import { User } from "/blog/app/models/user.ts";'
const onceLoaded = 'import { User } from "/blog/.piston/loaded-classes.js";'

test.each([
  ['a base class', 'class A extends User {}'],
  ['a static field', 'class A { static owner = User }'],
  ['a static block', 'class A { static { User.setup() } }'],
  ['a computed method name', 'class A { [User.key]() {} }'],
  ['a switch', 'switch (User.kind) {}'],
  [
    'both kinds of use',
    'class A extends User { make() { return new User() } }',
  ],
])('%s loads the file of the class first', (_, code) => {
  expect(imports(code)).toBe(fromItsFile)
})

test.each([
  ['a method', 'class A { owner() { return User } }'],
  ['an instance field', 'class A { owner = new User() }'],
  ['an arrow function', 'const find = () => User.first()'],
  ['a default argument', 'function find(model = User) {}'],
  ['a shorthand property', 'const all = () => ({ User })'],
  ['a var in an inner function', 'function a() { User; () => { var User } }'],
])('%s waits until every class has loaded', (_, code) => {
  expect(imports(code)).toBe(onceLoaded)
})

test('a component referenced only as a JSX tag gets an import', () => {
  expect(
    imports('const page = () => <PostsForm />', 'app/views/page.tsx'),
  ).toBe('import { PostsForm } from "/blog/.piston/loaded-classes.js";')
})

test.each([
  ['an import', "import { User } from './mine.js'; User.first()"],
  ['a namespace import', "import * as User from './mine.js'; User.first()"],
  ['a later declaration', 'const make = () => new User(); class User {}'],
  ['a destructured name', 'const { User } = models; User.first()'],
  ['a property name', 'const a = { User: 1 }; a.User'],
  ['a re-export', "export { User } from './mine.js'"],
  ['a renamed re-export', "export { Text as User } from './mine.js'"],
  ['a type', 'let user: User'],
  [
    'a local variable in a static block',
    'class A { static { const { User } = { User: 1 }; User } }',
  ],
])('%s gets no import', (_, code) => {
  expect(imports(code)).toBe('')
})

test.each([
  ['config/routes.ts', 'export default () => User', onceLoaded],
  ['db/seeds.ts', 'await User.first()', fromItsFile],
  ['test/user_test.ts', 'class Admin extends User {}', fromItsFile],
  ['test/other_test.ts', 'const a = 1', ''],
])('%s loads every class first', (path, code, ownImports) => {
  expect(imports(code, path)).toBe(
    ['import "/blog/.piston/classes.js";', ownImports]
      .filter(Boolean)
      .join('\n'),
  )
})

test('a settings file loads only the class it needs', () => {
  expect(imports('export const code = User.code', 'config/settings.ts')).toBe(
    fromItsFile,
  )
})

test('a class file does not import itself', () => {
  expect(
    imports('export class User { static make() { return new User() } }'),
  ).toBe('')
})

test("Piston's names come from their package", () => {
  expect(imports('export default routes(() => {})')).toBe(
    'import { routes } from "@pistonjs/core";',
  )

  expect(imports('const base = () => Controller')).toBe(
    'import { Controller } from "@pistonjs/core";',
  )
})

test('storage names autoload conditionally and allow local imports, variables and parameters', () => {
  const storageOnly = namesFor(new Set(['@pistonjs/core', '@pistonjs/storage']))

  const storageAndDatabase = namesFor(
    new Set(['@pistonjs/core', '@pistonjs/database', '@pistonjs/storage']),
  )

  const withNames = (code: string, names: ReadonlyMap<string, string>) => {
    const { program } = parseSync('app/models/invoice.ts', code)

    const output = addImports(
      { path: 'app/models/invoice.ts', code, program },
      '/blog',
      classes,
      names,
    ).code

    return output.slice(0, output.indexOf(code)).trimEnd()
  }

  expect(withNames('const read = () => bucket().get("a")', storageOnly)).toBe(
    'import { bucket } from "@pistonjs/storage";',
  )

  expect(withNames("cached('a', '1 minute', load)", storageOnly)).toBe(
    'import { cached } from "@pistonjs/storage/cache";',
  )

  expect(withNames("uncache('a')", storageOnly)).toBe(
    'import { uncache } from "@pistonjs/storage/cache";',
  )

  expect(withNames("cached('a', '1 minute', load)", pistonNames)).toBe('')

  expect(withNames('const field = file()', storageOnly)).toBe('')

  expect(withNames('const field = file()', storageAndDatabase)).toBe(
    'import { file } from "@pistonjs/storage/fields";',
  )

  expect(
    withNames("import { file } from './mine.js'; file()", storageAndDatabase),
  ).toBe('')

  expect(
    withNames("import { bucket } from './mine.js'; bucket()", storageOnly),
  ).toBe('')

  expect(
    withNames(
      'const file = "local"; export const x = file',
      storageAndDatabase,
    ),
  ).toBe('')

  expect(
    withNames('const bucket = "local"; export const x = bucket', storageOnly),
  ).toBe('')

  // A parameter or local variable inside a function hides the inserted import.
  expect(
    withNames(
      'export function read(file: string) { return file }',
      storageAndDatabase,
    ),
  ).toBe('import { file } from "@pistonjs/storage/fields";')

  expect(
    withNames(
      'export function read() { const bucket = "local"; return bucket }',
      storageOnly,
    ),
  ).toBe('import { bucket } from "@pistonjs/storage";')
})

test('each import sits on its own line ahead of the file with a source map', () => {
  const code = 'const a = 1\nexport const make = () => new User(a)'
  const { program } = parseSync('file.ts', code)

  const output = addImports(
    { path: 'app/models/file.ts', code, program },
    '/blog',
    classes,
    pistonNames,
  )

  expect(output.code).toBe(`${onceLoaded}\n${code}`)
  expect(output.map.mappings).toMatch(/^;AAAA,/)
})
