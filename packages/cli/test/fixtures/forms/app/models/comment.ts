export class Comment extends Model.fields({
  body: text().required().min(3),
  postId: integer().required(),
}) {}
