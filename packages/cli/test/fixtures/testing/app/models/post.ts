export class Post extends Model.fields({
  title: string().required().max(120),
  body: text(),
}) {
  summary(): string {
    return this.title.toUpperCase()
  }
}
