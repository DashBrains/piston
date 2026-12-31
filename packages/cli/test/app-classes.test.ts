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

test('a name that JavaScript or Piston uses is rejected', () => {
  addFile('app/models/event.ts')
  expect(() => findAppClasses(root)).toThrow('JavaScript already uses')

  rmSync(path.join(root, 'app/models/event.ts'))
  addFile('app/controllers/controller.ts')
  expect(() => findAppClasses(root)).toThrow('Piston already uses')
})

test('every value that core exports is autoloaded', () => {
  const names = [...pistonNames].filter(([, from]) => from === '@pistonjs/core')

  expect(names.map(([name]) => name).sort()).toEqual(Object.keys(core).sort())
})
