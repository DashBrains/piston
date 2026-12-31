import { env } from 'cloudflare:workers'
import { registryTable } from './model.js'

type RegistryState = 'pending' | 'ready' | 'deleting'

interface RegistryRow {
  readonly objectClass: string
  readonly uuid: string
  readonly lookup: string
  readonly lookupKey: string
}

function statement(
  sql: string,
  ...values: (string | number)[]
): D1PreparedStatement {
  const { DB } = env as { DB?: D1Database }

  if (DB === undefined) {
    throw new Error(
      'The object registry needs a D1 binding named DB. Use piston() or pistonTest() with @pistonjs/database.',
    )
  }

  return DB.prepare(sql).bind(...values)
}

export async function reserve(row: RegistryRow): Promise<boolean> {
  const now = Date.now()

  const result = await statement(
    `INSERT INTO ${registryTable} (object_class, uuid, lookup, lookup_key, state, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'pending', ?, ?) ON CONFLICT (lookup_key) DO NOTHING`,
    row.objectClass,
    row.uuid,
    row.lookup,
    row.lookupKey,
    now,
    now,
  ).run()

  return result.meta.changes === 1
}

export async function transition(
  uuid: string,
  from: RegistryState,
  to: RegistryState,
  olderThan?: number,
): Promise<boolean> {
  const result = await statement(
    `UPDATE ${registryTable} SET state = ?, updated_at = ? WHERE uuid = ? AND state = ?
     ${olderThan === undefined ? '' : 'AND updated_at < ?'}`,
    to,
    Date.now(),
    uuid,
    from,
    ...(olderThan === undefined ? [] : [olderThan]),
  ).run()

  return result.meta.changes === 1
}

export async function updateLookup({
  uuid,
  lookup,
  lookupKey,
}: Omit<RegistryRow, 'objectClass'>): Promise<boolean> {
  const result = await statement(
    `UPDATE OR IGNORE ${registryTable} SET lookup = ?, lookup_key = ?, updated_at = ?
     WHERE uuid = ? AND state = 'ready'`,
    lookup,
    lookupKey,
    Date.now(),
    uuid,
  ).run()

  return result.meta.changes === 1
}

export async function removeDeleting(uuid: string): Promise<void> {
  await statement(
    `DELETE FROM ${registryTable} WHERE uuid = ? AND state = 'deleting'`,
    uuid,
  ).run()
}
