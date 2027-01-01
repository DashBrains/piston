import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import * as core from '@pistonjs/core'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { findAppClasses } from '../src/autoload/app-classes.js'
import { findObjectClasses } from '../src/autoload/objects.js'
import {
  namesByPackage,
  reservedPistonNames,
  typeDeclarationsFor,
} from '../src/autoload/piston-names.js'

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
  ['app/models/model.ts', 'Model', 'Piston'],
  ['app/objects/durable_object.ts', 'DurableObject', 'Piston'],
  ['app/models/stored_file.ts', 'StoredFile', 'Piston'],
  ['app/models/public_stored_file.ts', 'PublicStoredFile', 'Piston'],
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
  expect([...(namesByPackage['@pistonjs/core'] ?? [])].sort()).toEqual(
    Object.keys(core).sort(),
  )

  expect(reservedPistonNames.has('Cookies')).toBe(true)
  expect(reservedPistonNames.has('bucket')).toBe(true)
  expect(reservedPistonNames.has('file')).toBe(true)
  expect(reservedPistonNames.has('StoredFile')).toBe(true)
  expect(reservedPistonNames.has('PublicStoredFile')).toBe(true)
  expect(reservedPistonNames.has('publicFiles')).toBe(true)
  expect(reservedPistonNames.has('removeUnusedFiles')).toBe(true)

  expect(typeDeclarationsFor(new Set(['@pistonjs/core']))).toContain(
    "  type Cookies = import('@pistonjs/core').Cookies",
  )
})

test('findObjectClasses finds concrete classes in app/objects/ and its subfolders', () => {
  const write = (file: string, content: string): void => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    writeFileSync(path.join(root, file), content)
  }

  write(
    'app/objects/application_object.ts',
    'export class ApplicationObject extends DurableObject {}\n',
  )

  write(
    'app/objects/base_room.ts',
    'export abstract class BaseRoom extends ApplicationObject {}\n',
  )

  write(
    'app/objects/shared_base.ts',
    'abstract class SharedBase extends ApplicationObject {}\nexport { SharedBase }\n',
  )

  write(
    'app/objects/live_scores.ts',
    'export class LiveScores extends ApplicationObject {}\n',
  )

  write(
    'app/objects/rooms/chat_room.ts',
    'abstract class Helper {}\nexport class ChatRoom extends BaseRoom {}\n',
  )

  write('app/models/post.ts', 'export class Post extends ApplicationModel {}\n')

  const classes = findAppClasses(root)

  expect([
    ...findObjectClasses(root, classes, new Set(['@pistonjs/objects'])),
  ]).toEqual([
    ['LiveScores', 'app/objects/live_scores.ts'],
    ['ChatRoom', 'app/objects/rooms/chat_room.ts'],
  ])

  expect(() => findObjectClasses(root, classes, new Set())).toThrow(
    'does not depend on @pistonjs/objects',
  )
})
