import { type DrizzleQueryError } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Model,
  boolean,
  datetime,
  float,
  integer,
  string,
  text,
} from '../src/index.js'
import { d1 } from './d1.js'

const nextCode = vi.fn(() => 'generated')

class Reading extends Model.fields({
  label: string().required().unique(),
  shortText: string(),
  longText: text(),
  count: integer(),
  mean: float(),
  enabled: boolean(),
  measuredAt: datetime(),
  unit: string().default('cm'),
  code: string().default(nextCode),
}) {}

beforeEach(async () => {
  await d1.prepare('DROP TABLE IF EXISTS readings').run()

  await d1
    .prepare(
      `CREATE TABLE readings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      label TEXT NOT NULL UNIQUE, short_text TEXT, long_text TEXT,
      count INTEGER, mean REAL, enabled INTEGER, measured_at INTEGER,
      unit TEXT NOT NULL DEFAULT 'cm', code TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
    )`,
    )
    .run()

  nextCode.mockReset()
})

describe('field persistence', () => {
  it('exposes required, unique and default constraints on the Drizzle table', () => {
    expect(Reading.table.label).toMatchObject({ notNull: true, isUnique: true })
    expect(Reading.table.unit).toMatchObject({ notNull: true, default: 'cm' })

    expect(Reading.table.code).toMatchObject({
      notNull: true,
      defaultFn: nextCode,
    })

    expect(Reading.table.count.notNull).toBe(false)
  })

  it('rejects a default that is not a valid date', () => {
    expect(() => datetime().default(new Date('soon'))).toThrow(
      'A default must be a valid date.',
    )
  })

  it('round trips each field type and preserves false, zero and empty strings', async () => {
    const measuredAt = new Date('2026-12-27T10:15:30.123Z')

    const values = {
      label: 'sample',
      shortText: '',
      longText: 'First line\nSecond line',
      count: 0,
      mean: 1.25,
      enabled: false,
      measuredAt,
    }

    const reading = await Reading.create(values)

    expect(reading).toMatchObject(values)
    expect(await Reading.find(reading.id)).toMatchObject(values)

    expect(
      await d1.prepare('SELECT measured_at, enabled FROM readings').first(),
    ).toEqual({ measured_at: measuredAt.getTime(), enabled: 0 })
  })

  it('round trips null in every nullable field', async () => {
    const values = {
      label: 'missing',
      shortText: null,
      longText: null,
      count: null,
      mean: null,
      enabled: null,
      measuredAt: null,
    }

    const reading = await Reading.create(values)

    expect(reading).toMatchObject(values)
    expect(await Reading.find(reading.id)).toMatchObject(values)
  })

  it('applies defaults once per insert and preserves explicit values', async () => {
    nextCode.mockReturnValueOnce('first').mockReturnValueOnce('second')

    const first = await Reading.create({ label: 'first' })
    const second = await Reading.create({ label: 'second' })
    const third = await Reading.create({ label: 'third', unit: '', code: '' })

    expect(first).toMatchObject({ unit: 'cm', code: 'first', count: null })
    expect(second).toMatchObject({ unit: 'cm', code: 'second' })
    expect(third).toMatchObject({ unit: '', code: '' })
    await first.update({ count: 3 })

    expect(await Reading.find(first.id)).toMatchObject({
      unit: 'cm',
      code: 'first',
      count: 3,
    })

    expect(nextCode).toHaveBeenCalledTimes(2)
  })

  it('rejects missing required fields and null defaults in D1', async () => {
    // @ts-expect-error A JavaScript caller can omit a required field.
    const missing = Reading.create({})

    await expect(missing).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: expect.stringContaining(
          'NOT NULL constraint failed: readings.label',
        ),
      }),
    } satisfies Partial<DrizzleQueryError>)

    // @ts-expect-error A JavaScript caller can pass null for a field with a default.
    const nullDefault = Reading.create({ label: 'null default', unit: null })

    await expect(nullDefault).rejects.toMatchObject({
      cause: expect.objectContaining({
        message: expect.stringContaining(
          'NOT NULL constraint failed: readings.unit',
        ),
      }),
    } satisfies Partial<DrizzleQueryError>)
  })

  it('rejects unique violations on insert and update', async () => {
    const first = await Reading.create({ label: 'first' })
    const second = await Reading.create({ label: 'second' })

    const violation = {
      cause: expect.objectContaining({
        message: expect.stringContaining(
          'UNIQUE constraint failed: readings.label',
        ),
      }),
    } satisfies Partial<DrizzleQueryError>

    await expect(Reading.create({ label: first.label })).rejects.toMatchObject(
      violation,
    )

    await expect(second.update({ label: first.label })).rejects.toMatchObject(
      violation,
    )

    expect((await second.reload()).label).toBe('second')
  })
})
