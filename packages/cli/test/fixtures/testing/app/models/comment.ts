export class Comment extends Model.fields({
  body: text().required(),
  post: belongsTo(() => Post).required(),
}) {}
