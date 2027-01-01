import { execFile } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { copyModelsFixture, runPiston } from '../support/models-fixture.js'

const exec = promisify(execFile)
const cli = path.resolve(import.meta.dirname, '../..')
let root = ''

beforeEach(() => {
  root = copyModelsFixture()
})

afterEach(() => {
  rmSync(root, { recursive: true })
})

function write(file: string, contents: string): void {
  const fullPath = path.join(root, file)
  mkdirSync(path.dirname(fullPath), { recursive: true })
  writeFileSync(fullPath, contents)
}

function read(file: string): string {
  return readFileSync(path.join(root, file), 'utf8')
}

function has(file: string): boolean {
  return existsSync(path.join(root, file))
}

function run(...args: string[]) {
  return runPiston(root, args)
}

function enableObjects(): void {
  write(
    'package.json',
    '{ "type": "module", "dependencies": { "@pistonjs/core": "workspace:*", "@pistonjs/database": "workspace:*", "@pistonjs/objects": "workspace:*" } }',
  )
}

async function expectFormat(...files: string[]): Promise<void> {
  const prettier = path.join(
    cli,
    '../../node_modules/prettier/bin/prettier.cjs',
  )

  const result = await exec(process.execPath, [prettier, '--check', ...files], {
    cwd: root,
  })

  expect(result.stderr).toBe('')
}

test('requires @pistonjs/objects and a concrete Durable Object class in app/objects', async () => {
  expect((await run('--help')).stdout).toContain('piston generate channel')

  const missingPackage = await run('g', 'channel', 'Room')
  expect(missingPackage).toMatchObject({ status: 1, stdout: '' })
  expect(missingPackage.stderr).toContain('@pistonjs/objects')
  expect(has('app/channels')).toBe(false)

  enableObjects()

  const missingObject = await run('g', 'channel', 'Room')
  expect(missingObject).toMatchObject({ status: 1, stdout: '' })
  expect(missingObject.stderr).toContain('piston generate object Room')
  expect(missingObject.stderr).toContain('--object')
  expect(has('app/channels')).toBe(false)

  const missingExplicit = await run(
    'g',
    'channel',
    'Presence',
    '--object',
    'Room',
  )

  expect(missingExplicit).toMatchObject({ status: 1, stdout: '' })
  expect(missingExplicit.stderr).toContain('piston generate object Room')
  expect(has('app/channels')).toBe(false)

  write(
    'app/objects/base_room.ts',
    'export abstract class BaseRoom extends ApplicationObject {}\n',
  )

  const abstractObject = await run('g', 'channel', 'BaseRoom')
  expect(abstractObject).toMatchObject({ status: 1, stdout: '' })
  expect(abstractObject.stderr).toContain('piston generate object BaseRoom')
  expect(has('app/channels')).toBe(false)
})

test('generates a channel with fields, supports dry-run and prints the route without editing config/routes.ts', async () => {
  enableObjects()

  write(
    'app/objects/room.ts',
    'export class Room extends ApplicationObject {}\n',
  )

  const routesBefore = read('config/routes.ts')

  const preview = await run(
    'g',
    'channel',
    'Room',
    'body:string:required:max=2000',
    'sentAt:datetime:default=2026-01-01T12:30:00Z',
    '--dry-run',
  )

  expect(preview).toMatchObject({ status: 0, stderr: '' })

  expect(preview.stdout).toContain(
    'create  app/channels/application_channel.ts',
  )

  expect(preview.stdout).toContain('create  app/channels/room_channel.ts')
  expect(preview.stdout).toContain('create  test/channels/room_channel_test.ts')
  expect(preview.stdout).not.toContain('Add this route')
  expect(has('app/channels')).toBe(false)

  const created = await run(
    'g',
    'channel',
    'Room',
    'body:string:required:max=2000',
    'sentAt:datetime:default=2026-01-01T12:30:00Z',
  )

  expect(created).toMatchObject({ status: 0, stderr: '' })
  expect(created.stdout).toContain('Add this route to config/routes.ts:')

  expect(created.stdout).toContain(
    "r.inside(Room, (c) => Room.named(c.req.param('id')), (r) => {",
  )

  expect(created.stdout).toContain("r.channel('/rooms/:id/live', RoomChannel)")
  expect(read('config/routes.ts')).toBe(routesBefore)

  expect(read('app/channels/application_channel.ts')).toBe(
    'export abstract class ApplicationChannel extends Channel {}\n',
  )

  expect(read('app/channels/room_channel.ts')).toBe(
    [
      "import * as z from 'zod'",
      '',
      'export class RoomChannel extends ApplicationChannel.in({ room: Room }).message({',
      '  body: z.string().min(1).max(2000),',
      "  sentAt: z.iso.datetime().default('2026-01-01T12:30:00.000Z'),",
      '}) {',
      '  authorize() {',
      '    // Return the member data to accept the connection, or false to refuse it.',
      '    return false',
      '  }',
      '',
      '  received() {}',
      '}',
      '',
    ].join('\n'),
  )

  expect(read('test/channels/room_channel_test.ts')).toBe(
    [
      "import { expect, test } from 'vitest'",
      '',
      "test('RoomChannel refuses connections until authorize() allows them', async () => {",
      "  const response = await request.get('/rooms/sample/live', undefined, {",
      "    headers: { upgrade: 'websocket' },",
      '  })',
      '',
      '  expect(response.status).toBe(403)',
      '})',
      '',
    ].join('\n'),
  )

  await expectFormat(
    'app/channels/application_channel.ts',
    'app/channels/room_channel.ts',
    'test/channels/room_channel_test.ts',
  )
})

test('normalizes RoomChannel, omits message and received without fields, and respects conflicts and --object', async () => {
  enableObjects()

  write(
    'app/objects/chat/live_room.ts',
    'export class LiveRoom extends ApplicationObject {}\n',
  )

  write(
    'app/channels/application_channel.ts',
    'export abstract class ApplicationChannel extends Channel {\n  connected() {}\n}\n',
  )

  const created = await run('g', 'channel', 'LiveRoomChannel')
  expect(created).toMatchObject({ status: 0, stderr: '' })
  expect(created.stdout).not.toContain('application_channel.ts')
  expect(read('app/channels/application_channel.ts')).toContain('connected()')

  expect(read('app/channels/live_room_channel.ts')).toBe(
    [
      'export class LiveRoomChannel extends ApplicationChannel.in({',
      '  liveRoom: LiveRoom,',
      '}) {',
      '  authorize() {',
      '    // Return the member data to accept the connection, or false to refuse it.',
      '    return false',
      '  }',
      '}',
      '',
    ].join('\n'),
  )

  const customObject = await run(
    'g',
    'channel',
    'Presence',
    '--object',
    'live_room',
  )

  expect(customObject).toMatchObject({ status: 0, stderr: '' })

  expect(customObject.stdout).toContain(
    "r.channel('/live_rooms/:id/presence', PresenceChannel)",
  )

  expect(read('app/channels/presence_channel.ts')).toContain(
    'liveRoom: LiveRoom',
  )

  expect(read('test/channels/presence_channel_test.ts')).toContain(
    "'/live_rooms/sample/presence'",
  )

  write('app/channels/live_room_channel.ts', '// Custom channel\n')

  const conflict = await run('g', 'channel', 'LiveRoom')
  expect(conflict).toMatchObject({ status: 1, stdout: '' })
  expect(conflict.stderr).toContain('app/channels/live_room_channel.ts')

  const skipped = await run('g', 'channel', 'LiveRoom', '--skip')
  expect(skipped).toMatchObject({ status: 0, stderr: '' })
  expect(skipped.stdout).toContain('skip  app/channels/live_room_channel.ts')
  expect(skipped.stdout).not.toContain('Add this route')
  expect(read('app/channels/live_room_channel.ts')).toBe('// Custom channel\n')

  const forced = await run('g', 'channel', 'LiveRoom', '--force')
  expect(forced).toMatchObject({ status: 0, stderr: '' })

  expect(forced.stdout).toContain(
    'overwrite  app/channels/live_room_channel.ts',
  )

  expect(read('app/channels/live_room_channel.ts')).toContain(
    'class LiveRoomChannel',
  )

  expect(await run('g', 'channel', 'Application')).toMatchObject({
    status: 1,
    stderr: expect.stringContaining('ApplicationChannel'),
  })

  expect(await run('g', 'channel', 'LiveRoom', '--typo')).toMatchObject({
    status: 2,
    stderr: expect.stringContaining("Unknown option '--typo'"),
  })

  await expectFormat(
    'app/channels/live_room_channel.ts',
    'test/channels/live_room_channel_test.ts',
    'app/channels/presence_channel.ts',
    'test/channels/presence_channel_test.ts',
  )
})

test('uses Store.find and Store.create for a registered Durable Object', async () => {
  enableObjects()

  write(
    'app/objects/store.ts',
    "export class Store extends ApplicationObject {\n  static lookup = ['domain'] as const\n}\n",
  )

  write(
    'app/objects/board.ts',
    'export class Board extends ApplicationObject {\n  static lookup = [] as const\n}\n',
  )

  const store = await run('g', 'channel', 'Store')
  expect(store).toMatchObject({ status: 0, stderr: '' })

  expect(store.stdout).toContain(
    "r.inside(Store, (c) => Store.find(c.req.param('id')), (r) => {",
  )

  expect(read('test/channels/store_channel_test.ts')).toContain(
    "const store = await Store.create({ domain: 'sample-domain' })",
  )

  expect(read('test/channels/store_channel_test.ts')).toContain(
    '`/stores/${store.id}/live`',
  )

  const board = await run('g', 'channel', 'Board')
  expect(board).toMatchObject({ status: 0, stderr: '' })

  expect(read('test/channels/board_channel_test.ts')).toContain(
    'const board = await Board.create()',
  )

  await expectFormat(
    'app/channels/store_channel.ts',
    'test/channels/store_channel_test.ts',
    'app/channels/board_channel.ts',
    'test/channels/board_channel_test.ts',
  )
})
