export class Post extends ApplicationModel.fields({
  title: string().required().max(120),
  body: text(),
  publishedAt: datetime(),
}) {
  comments = hasMany(() => Comment, { onDelete: 'delete' })

  static published() {
    return this.where({ publishedAt: { not: null } })
  }
}
