/** Names the migration that could not run when a Durable Object woke. */
export class MigrationFailed extends Error {
  override readonly name = 'MigrationFailed'

  constructor(
    readonly object: string,
    readonly migration: string,
    options?: ErrorOptions,
  ) {
    super(
      `Could not migrate ${object} using ${migration}. Fix the migration and deploy again.`,
      options,
    )
  }
}
