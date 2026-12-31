import { expect, it } from 'vitest'
import { Model, string } from '../src/index.js'

class Post extends Model.fields({ title: string().required() }) {}

it.each([
  'id',
  'createdAt',
  'updatedAt',
  'constructor',
  '__proto__',
  'toString',
  'save',
  'update',
])('rejects the reserved field name %s', (field) => {
  expect(() => Model.fields({ [field]: string() })).toThrow(
    `field named ${field}`,
  )
})

it('reserves methods and getters from ApplicationModel', () => {
  class ApplicationModel extends Model {
    get label(): string {
      return this.constructor.name
    }
  }

  expect(() => ApplicationModel.fields({ label: string() })).toThrow(
    'field named label',
  )
})

it('keeps the validated field set when the original definitions are edited', () => {
  const definitions = { title: string() }
  class Note extends Model.fields(definitions) {}

  Object.defineProperty(definitions, '__proto__', {
    value: string(),
    enumerable: true,
  })

  const extra = { ['__proto__']: 'unexpected' }

  expect(() => new Note({ title: 'Original', ...extra })).toThrow(
    'Note has no field named __proto__.',
  )
})

it.each([
  'missing',
  'id',
  '__proto__',
  'constructor',
  'toString',
  'hasOwnProperty',
])('rejects assigning %s on create and update', async (field) => {
  const extra = { [field]: 'unexpected' }
  const post = new Post({ title: 'Original' })

  await expect(Post.create({ title: 'New', ...extra })).rejects.toThrow(
    `no field named ${field}`,
  )

  await expect(post.update({ title: 'New', ...extra })).rejects.toThrow(
    `no field named ${field}`,
  )

  expect(post.title).toBe('Original')
  expect(Object.getPrototypeOf(post)).toBe(Post.prototype)
})
