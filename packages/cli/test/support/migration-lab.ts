import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { type SQLiteTable, getTableConfig } from 'drizzle-orm/sqlite-core'
import { type LocalDatabase } from '../../src/database/open-database.js'
import { applyMigrations } from '../../src/migrations/apply.js'
import { migrationsDirectory } from '../../src/migrations/directory.js'
import { readMigrations } from '../../src/migrations/read.js'
import { schemaChanges } from '../../src/migrations/schema.js'
import { schemaFile } from '../../src/migrations/snapshot.js'

/** New names, such as `{ posts: 'articles', 'articles.body': 'text' }`. */
type Renames = Readonly<Record<string, string>>

/** Generates and applies migrations without starting the command. */
export class MigrationLab {
  readonly root = mkdtempSync(path.join(tmpdir(), 'piston-migrations-'))
  readonly #database: LocalDatabase
  #count = 0

  constructor(database: LocalDatabase) {
    this.#database = database
    mkdirSync(path.join(this.root, migrationsDirectory), { recursive: true })
  }

  /** Writes and applies the migration for these tables. Returns its SQL. */
  async change(
    tables: readonly SQLiteTable[],
    renames: Renames = {},
  ): Promise<string> {
    const sql = await this.generate(tables, renames)
    await this.migrate()

    return sql
  }

  async generate(
    tables: readonly SQLiteTable[],
    renames: Renames = {},
  ): Promise<string> {
    const { sql, snapshot } = await schemaChanges(
      this.root,
      Object.fromEntries(
        tables.map((table) => [getTableConfig(table).name, table]),
      ),
      ({ kind, subject, removed, added }) => {
        const name =
          renames[kind === 'table' ? removed : `${subject}.${removed}`]

        if (name !== undefined && !added.includes(name)) {
          throw new Error(`${name} is not one of ${added.join(', ')}.`)
        }

        return Promise.resolve(name)
      },
    )

    const text = sql.join('\n--> statement-breakpoint\n')
    this.write(text)
    writeFileSync(path.join(this.root, schemaFile), JSON.stringify(snapshot))

    return text
  }

  /** Adds a migration that a developer writes. */
  write(sql: string): void {
    this.#count += 1
    const file = `${String(this.#count).padStart(4, '0')}_change.sql`
    writeFileSync(path.join(this.root, migrationsDirectory, file), sql)
  }

  /** Changes the text of the newest migration. */
  edit(from: string, to: string): void {
    const folder = path.join(this.root, migrationsDirectory)
    const file = path.join(folder, readdirSync(folder).sort().at(-1) ?? '')
    const sql = readFileSync(file, 'utf8')

    if (!sql.includes(from)) throw new Error(`No "${from}" in:\n${sql}`)

    writeFileSync(
      file,
      sql.replace(from, () => to),
    )
  }

  async migrate(): Promise<void> {
    await applyMigrations(this.#database, await readMigrations(this.root))
  }

  async query(sql: string): Promise<Record<string, unknown>[]> {
    const { results } = await this.#database.prepare(sql).all()

    return results
  }

  /** Copies the migrations, so that a test can see whether they changed. */
  files(): Record<string, string> {
    const folder = path.join(this.root, 'db')
    const names = readdirSync(folder, { recursive: true, encoding: 'utf8' })

    return Object.fromEntries(
      names
        .filter((name) => path.extname(name) !== '')
        .map((name) => [name, readFileSync(path.join(folder, name), 'utf8')]),
    )
  }

  /** Removes the files and every table, for the next test. */
  async reset(): Promise<void> {
    rmSync(this.root, { recursive: true })

    const tables = await this.query(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
    )

    await this.#database.batch(
      [
        'PRAGMA defer_foreign_keys = true',
        ...tables.map(({ name }) => `DROP TABLE \`${String(name)}\``),
      ].map((sql) => this.#database.prepare(sql)),
    )
  }
}
