import { env } from 'cloudflare:workers'
import { type Duration, parseDuration } from '@pistonjs/core/duration'
import { readSigned, signValue } from '@pistonjs/core/signing'
import { eq, getTableColumns, getTableName, sql } from 'drizzle-orm'
import { objectConnection, runQuery } from '../connection/index.js'
import {
  RecordNotFound,
  type Source,
  columnOf,
  loadRow,
} from '../records/index.js'

export interface SignedTokenOptions<Field extends string> {
  readonly expiresIn: Duration
  readonly untilChanged?: readonly Field[] | undefined
}

interface Token {
  readonly model: string
  readonly table: string
  /** The Durable Object that holds the record, or null for D1. */
  readonly object: string | null
  readonly id: number
  readonly purpose: string
  readonly fields: readonly string[]
  readonly fingerprint: string
}

const utf8 = new TextEncoder()

export async function signRecord(
  model: Source,
  id: number,
  purpose: string,
  { expiresIn, untilChanged = [] }: SignedTokenOptions<string>,
): Promise<string> {
  const expiresAt = Date.now() + parseDuration(expiresIn, 'expiresIn')
  const fields = [...untilChanged]
  const { definedFields = {} } = model

  for (const field of fields) {
    if (!Object.hasOwn(definedFields, field)) {
      throw new TypeError(
        `${model.name} has no field named ${field}. Use a model field in untilChanged.`,
      )
    }
  }

  const scope = tokenScope(model)
  const saved = await tokenRow(model, id, fields)

  if (saved === undefined) throw new RecordNotFound(model.name, id)

  const token: Token = {
    ...scope,
    id,
    purpose,
    fields,
    fingerprint: await fingerprint(saved.values, fields),
  }

  return signValue(env, {
    purpose: 'token',
    value: JSON.stringify(token),
    expiresAt,
  })
}

export async function findSignedRecord(
  model: Source,
  purpose: string,
  signed: unknown,
): Promise<object | null> {
  if (typeof signed !== 'string') return null

  const value = await readSigned(env, { purpose: 'token', signed })

  if (value === undefined) return null

  // Only signRecord() can have written it.
  const token = JSON.parse(value) as Token
  const { id, fields } = token
  const scope = tokenScope(model)

  if (
    token.purpose !== purpose ||
    token.model !== scope.model ||
    token.table !== scope.table ||
    token.object !== scope.object
  ) {
    return null
  }

  // A deploy can remove a field while its tokens are still valid.
  if (
    fields.some((field) => !Object.hasOwn(model.definedFields ?? {}, field))
  ) {
    return null
  }

  const saved = await tokenRow(model, id, fields)

  if (
    saved === undefined ||
    (await fingerprint(saved.values, fields)) !== token.fingerprint
  ) {
    return null
  }

  return model[loadRow](saved.row)
}

function tokenScope(model: Source) {
  return {
    model: model.name,
    table: getTableName(model.table),
    object: objectConnection(model)?.id.toString() ?? null,
  }
}

async function tokenRow(model: Source, id: number, fields: readonly string[]) {
  const { table } = model

  // An untyped SQL expression reads the stored value without a column's decoder.
  const values = Object.fromEntries(
    fields.map((field) => [field, sql`${columnOf(model, field)}`]),
  )

  const [saved] = await runQuery(model, (database) =>
    database
      .select({
        row: getTableColumns(table),
        values: { id: table.id, ...values },
      })
      .from(table)
      .where(eq(table.id, id)),
  )

  return saved
}

async function fingerprint(
  values: Readonly<Record<string, unknown>>,
  fields: readonly string[],
): Promise<string> {
  const saved = fields.map((field) => values[field])

  const digest = await crypto.subtle.digest(
    'SHA-256',
    utf8.encode(JSON.stringify(saved)),
  )

  return btoa(String.fromCharCode(...new Uint8Array(digest)))
}
