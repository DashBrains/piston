/** A record was not deleted, because other records still belong to it. */
export class RecordHasChildren extends Error {
  override readonly name = 'RecordHasChildren'

  constructor(
    readonly model: string,
    readonly id: number,
    options?: ErrorOptions,
  ) {
    super(
      `${model} ${id} was not deleted, because other records belong to it or to its children. Delete those first. If they have a hasMany(), { onDelete: 'delete' } on it does that.`,
      options,
    )
  }
}
