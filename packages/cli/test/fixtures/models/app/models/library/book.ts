import * as z from 'zod'

export class Book extends ApplicationModel.fields({
  title: string().required().max(40),
  isbn: string()
    .unique()
    .check(z.string().regex(/^\d{13}$/)),
  author: belongsTo(() => Author).required(),
}) {
  static byAge() {
    return this.order('id')
  }
}
