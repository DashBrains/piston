export class Post extends ApplicationModel.fields({
  title: string().required(),
  body: text(),
  publishedAt: datetime(),
}) {}
