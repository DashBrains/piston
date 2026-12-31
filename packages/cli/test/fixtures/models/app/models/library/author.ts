export class Author extends ApplicationModel.fields({
  name: string().required(),
  // Book belongs to Author too, so TypeScript needs the name of the class.
  bestBook: belongsTo<Book>(() => Book),
}) {
  books = hasMany(() => Book)
}
