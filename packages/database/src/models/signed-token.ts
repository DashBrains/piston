import { env } from 'cloudflare:workers'
import { type Duration } from '@pistonjs/core/duration'
import { readSigned, sign, signValue, verify } from '@pistonjs/core/signing'
import { eq, getTableColumns, sql } from 'drizzle-orm'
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
  /** The Durable Object that holds the record, or null for D1. */
  readonly object: string | null
  readonly id: number
  readonly purpose: string
  readonly fields: readonly string[]
}

export async function signRecord(
  model: Source,
  id: number,
  purpose: string,
  { expiresIn, untilChanged = [] }: SignedTokenOptions<string>,
): Promise<string> {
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
  }

  const state = await sign(env, 'token-state', stateOf(token, saved.values))

  return signValue(env, {
    purpose: 'token',
    value: JSON.stringify([token, state]),
    expiresIn,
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
  const [token, state] = JSON.parse(value) as [Token, string]
  const { id, fields } = token
  const scope = tokenScope(model)

  if (
    token.purpose !== purpose ||
    token.model !== scope.model ||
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

  if (saved === undefined) return null

  const isCurrent = await verify(
    env,
    'token-state',
    stateOf(token, saved.values),
    state,
  )

  return isCurrent ? model[loadRow](saved.row) : null
}

function tokenScope(model: Source) {
  return {
    model: model.name,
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

/**
 * The saved values that end the token when they change. Only their signature
 * goes into the token, where anyone could guess a short value from a plain hash.
 */
function stateOf(
  token: Token,
  values: Readonly<Record<string, unknown>>,
): string {
  return JSON.stringify([token, token.fields.map((field) => values[field])])
}
