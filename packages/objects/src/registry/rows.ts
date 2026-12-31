import { env } from 'cloudflare:workers'
import { registryTable } from './model.js'

type RegistryState = 'pending' | 'ready' | 'deleting'

/**
 * Every write names the class. After a class is renamed, an old Worker version
 * then leaves the renamed rows alone.
 */
interface RowId {
  readonly objectClass: string
  readonly uuid: string
}

interface RegistryRow extends RowId {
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
  { objectClass, uuid }: RowId,
  from: RegistryState,
  to: RegistryState,
  olderThan?: number,
): Promise<boolean> {
  const result = await statement(
    `UPDATE ${registryTable} SET state = ?, updated_at = ?
     WHERE uuid = ? AND object_class = ? AND state = ?
     ${olderThan === undefined ? '' : 'AND updated_at < ?'}`,
    to,
    Date.now(),
    uuid,
    objectClass,
    from,
    ...(olderThan === undefined ? [] : [olderThan]),
  ).run()

  return result.meta.changes === 1
}

export async function updateLookup({
  objectClass,
  uuid,
  lookup,
  lookupKey,
}: RegistryRow): Promise<boolean> {
  const result = await statement(
    `UPDATE OR IGNORE ${registryTable} SET lookup = ?, lookup_key = ?, updated_at = ?
     WHERE uuid = ? AND object_class = ? AND state = 'ready'`,
    lookup,
    lookupKey,
    Date.now(),
    uuid,
    objectClass,
  ).run()

  return result.meta.changes === 1
}

export async function removeDeleting({
  objectClass,
  uuid,
}: RowId): Promise<void> {
  await statement(
    `DELETE FROM ${registryTable} WHERE uuid = ? AND object_class = ? AND state = 'deleting'`,
    uuid,
    objectClass,
  ).run()
}
