export class Post extends Model.fields({
  title: string().required(),
  member: belongsTo(() => Member).required(),
}) {}
