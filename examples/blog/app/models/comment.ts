export class Comment extends ApplicationModel.fields({
  body: text().required(),
  post: belongsTo(() => Post).required(),
}) {}
