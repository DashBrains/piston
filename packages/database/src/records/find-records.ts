import { type SQL, and } from 'drizzle-orm'
import { runQuery } from '../connection/index.js'
import { type Source, loadRow } from './source.js'

interface Selection {
  readonly conditions?: readonly SQL[]
  readonly orders?: readonly SQL[]
  readonly limit?: number | undefined
}

/** Reads the matching rows of a model and makes a record from each. */
export async function findRecords(
  source: Source,
  { conditions = [], orders = [], limit }: Selection,
): Promise<object[]> {
  const rows = await runQuery(source, (database) => {
    const query = database
      .select()
      .from(source.table)
      .where(and(...conditions))
      .orderBy(...orders)
      .$dynamic()

    return limit === undefined ? query : query.limit(limit)
  })

  return rows.map((row) => source[loadRow](row))
}
