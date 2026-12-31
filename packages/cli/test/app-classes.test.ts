import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as core from '@pistonjs/core'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { findAppClasses } from '../src/autoload/app-classes.js'
import { pistonNames } from '../src/autoload/piston-names.js'

let root = ''

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'piston-'))
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function addFile(file: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  writeFileSync(path.join(root, file), '')
}

test('a file name in snake case becomes the class name', () => {
  addFile('app/models/feed.ts')
  addFile('app/controllers/admin/feed_items_controller.ts')
  addFile('app/models/notes.md')
  addFile('app/models/types.d.ts')

  expect([...findAppClasses(root).keys()].sort()).toEqual([
    'Feed',
    'FeedItemsController',
  ])
})

test('two files for one class name are rejected with both paths', () => {
  addFile('app/models/report.ts')
  addFile('app/services/report.ts')

  expect(() => findAppClasses(root)).toThrow(
    'app/models/report.ts and app/services/report.ts would both hold a class named Report',
  )
})

test.each([
  ['app/models/blog-post.ts'],
  ['app/models/post.model.ts'],
  ['app/models/BlogPost.ts'],
  ['app/models/blog__post.ts'],
])('%s is rejected because it is not in snake case', (file) => {
  addFile(file)

  expect(() => findAppClasses(root)).toThrow(
    `${file} needs a name in snake case`,
  )
})

test.each([
  ['app/models/event.ts', 'Event', 'the Workers runtime'],
  ['app/models/cache.ts', 'Cache', 'the Workers runtime'],
  ['app/models/web_socket_pair.ts', 'WebSocketPair', 'the Workers runtime'],
  ['app/models/record.ts', 'Record', 'TypeScript'],
  ['app/controllers/controller.ts', 'Controller', 'Piston'],
])('%s is rejected because the name is taken', (file, name, owner) => {
  addFile(file)

  expect(() => findAppClasses(root)).toThrow(
    `${file} would hold a class named ${name}, but ${owner} already uses that name.`,
  )
})

test('a name that is no value in a Worker is allowed', () => {
  addFile('app/models/message.ts')
  addFile('app/models/storage.ts')

  expect([...findAppClasses(root).keys()]).toEqual(['Message', 'Storage'])
})

test('every value that core exports is autoloaded', () => {
  const names = [...pistonNames].filter(([, from]) => from === '@pistonjs/core')

  expect(names.map(([name]) => name).sort()).toEqual(Object.keys(core).sort())
})
