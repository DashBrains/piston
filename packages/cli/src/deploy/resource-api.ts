import * as z from 'zod'
import { type Cf } from './cf.js'

const id = z.string().min(1)

const d1 = z.object({
  uuid: id,
  name: id,
  jurisdiction: z.string().nullish(),
})

const r2 = z.object({ name: id })
const kv = z.object({ id, title: id })
const queue = z.object({ queue_id: id, queue_name: id })

export const resourceKinds = ['d1', 'r2', 'kv', 'queue'] as const
export type ResourceKind = (typeof resourceKinds)[number]

export interface Resource {
  readonly kind: ResourceKind
  readonly name: string
  readonly jurisdiction: string | undefined
}

export async function findResource(
  cf: Cf,
  { kind, name, jurisdiction }: Resource,
): Promise<string | undefined> {
  switch (kind) {
    case 'd1':
      return findOnPages(cf, 'd1 list', ['--name', name], d1, (item) =>
        item.name === name ? item.uuid : undefined,
      )
    case 'r2':
      return findBucket(cf, name, jurisdiction)
    case 'kv':
      return findOnPages(cf, 'kv namespaces list', [], kv, (item) =>
        item.title === name ? item.id : undefined,
      )
    case 'queue':
      return findOnPages(cf, 'queues list', ['--name', name], queue, (item) =>
        item.queue_name === name ? item.queue_name : undefined,
      )
  }
}

export function findQueueId(cf: Cf, name: string): Promise<string | undefined> {
  return findOnPages(cf, 'queues list', ['--name', name], queue, (item) =>
    item.queue_name === name ? item.queue_id : undefined,
  )
}

export async function databaseJurisdiction(
  cf: Cf,
  database: string,
): Promise<string | undefined> {
  const { jurisdiction } = await cf.read('d1 get', [database], d1)

  return jurisdiction ?? undefined
}

export async function databaseName(cf: Cf, database: string): Promise<string> {
  const { name } = await cf.read('d1 get', [database], d1)

  return name
}

async function findOnPages<T>(
  cf: Cf,
  command: string,
  args: string[],
  itemSchema: z.ZodType<T>,
  match: (item: T) => string | undefined,
): Promise<string | undefined> {
  const schema = z.array(itemSchema)

  for (let index = 1; ; index += 1) {
    const { value, page } = await cf.page(
      command,
      [...args, '--page', String(index)],
      schema,
    )

    for (const item of value) {
      const id = match(item)

      if (id !== undefined) return id
    }

    if (page?.page !== undefined && page.page !== index) {
      throw new Error(`cf ${command} returned an unexpected page.`)
    }

    const last =
      page?.total_pages ??
      (page?.total_count !== undefined && page.per_page !== undefined
        ? Math.ceil(page.total_count / page.per_page)
        : index)

    if (index >= last) return undefined
  }
}

async function findBucket(
  cf: Cf,
  name: string,
  jurisdiction: string | undefined,
): Promise<string | undefined> {
  const command = 'r2 buckets list'

  const args = [
    '--name-contains',
    name,
    ...jurisdictionArgs('--cf-r2-jurisdiction', jurisdiction),
  ]

  const schema = z.object({ buckets: z.array(r2) })
  const seen = new Set<string>()
  let cursor: string | undefined

  do {
    const { value, page } = await cf.page(
      command,
      [...args, ...(cursor === undefined ? [] : ['--cursor', cursor])],
      schema,
    )

    if (value.buckets.some((bucket) => bucket.name === name)) return name

    cursor = page?.cursor || undefined

    if (cursor !== undefined) {
      if (seen.has(cursor))
        throw new Error(`cf ${command} repeated a page cursor.`)

      seen.add(cursor)
    }
  } while (cursor !== undefined)

  return undefined
}

export async function createResource(
  cf: Cf,
  { kind, name, jurisdiction }: Resource,
): Promise<string> {
  switch (kind) {
    case 'd1': {
      const { uuid } = await cf.read(
        'd1 create',
        ['--name', name, ...jurisdictionArgs('--jurisdiction', jurisdiction)],
        z.object({ uuid: id }),
      )

      return uuid
    }
    case 'r2': {
      const bucket = await cf.read(
        'r2 buckets create',
        [
          '--name',
          name,
          ...jurisdictionArgs('--cf-r2-jurisdiction', jurisdiction),
        ],
        r2,
      )

      return bucket.name
    }
    case 'kv': {
      const namespace = await cf.read(
        'kv namespaces create',
        ['--title', name],
        z.object({ id }),
      )

      return namespace.id
    }
    case 'queue': {
      const created = await cf.read(
        'queues create',
        ['--queue-name', name],
        queue,
      )

      return created.queue_name
    }
  }
}

function jurisdictionArgs(
  flag: string,
  jurisdiction: string | undefined,
): string[] {
  return jurisdiction ? [flag, jurisdiction] : []
}
