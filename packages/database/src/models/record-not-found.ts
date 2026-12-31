/** Thrown when no record has the requested ID. */
export class RecordNotFound extends Error {
  override readonly name = 'RecordNotFound'

  constructor(
    readonly model: string,
    readonly id: number | string,
  ) {
    super(`${model} ${id} was not found.`)
  }
}
