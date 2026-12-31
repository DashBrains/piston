export class Comment extends ApplicationModel.fields({
  body: text().required().min(1),
  post: belongsTo(() => Post).required(),
}) {}
