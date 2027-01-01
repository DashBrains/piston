export async function createCacheTable(database: D1Database): Promise<void> {
  await database
    .prepare(
      `
    CREATE TABLE cached_values (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )
  `,
    )
    .run()
}
