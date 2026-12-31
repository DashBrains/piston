import { parseSync } from 'vite'
import { expect, test } from 'vitest'
import { addImports } from '../src/autoload/add-imports.js'

const classes = new Map([
  ['Post', '/app/models/post.ts'],
  ['User', '/app/models/user.ts'],
])

function imports(code: string, path = '/config/file.ts'): string {
  const { program } = parseSync('file.js', code)
  const output = addImports({ path, code, program }, classes).code

  return output.slice(0, output.indexOf(code))
}

const direct = 'import { User } from "/app/models/user.ts";'
const late = "let User; __whenLoaded('User', (value) => { User = value });"

test.each([
  ['a base class', 'class A extends User {}'],
  ['a static field', 'class A { static owner = User }'],
  ['a static block', 'class A { static { User.setup() } }'],
  ['a computed method name', 'class A { [User.key]() {} }'],
  [
    'both kinds of use',
    'class A extends User { make() { return new User() } }',
  ],
])('%s is imported directly', (_, code) => {
  expect(imports(code)).toBe(direct)
})

test.each([
  ['a method', 'class A { owner() { return User } }'],
  ['an instance field', 'class A { owner = new User() }'],
  ['an arrow function', 'const find = () => User.first()'],
  ['a default argument', 'function find(model = User) {}'],
  ['a shorthand property', 'const all = () => ({ User })'],
])('%s waits until the class has loaded', (_, code) => {
  expect(imports(code)).toContain(late)
  expect(imports(code)).not.toContain(direct)
})

test.each([
  ['an import', "import { User } from './mine.js'; User.first()"],
  ['a namespace import', "import * as User from './mine.js'; User.first()"],
  ['a parameter', 'const name = (User) => User.name'],
  ['a later declaration', 'const make = () => new User(); class User {}'],
  ['a destructured name', 'const { User } = models; User.first()'],
  ['a property name', 'const a = { User: 1 }; a.User'],
  ['a class expression name', 'const A = class User { a() { User.b } }'],
])('%s keeps its own meaning', (_, code) => {
  expect(imports(code)).toBe('')
})

test('a class file registers its class and does not import itself', () => {
  const code = 'export class User { static make() { return new User() } }'
  const { program } = parseSync('user.js', code)
  const path = '/app/models/user.ts'
  const output = addImports({ path, code, program }, classes)

  expect(output.code).not.toContain(direct)
  expect(output.code.trimEnd()).toMatch(/__define\('User', User\);$/)
  expect(output.map.mappings).not.toBe('')
})
