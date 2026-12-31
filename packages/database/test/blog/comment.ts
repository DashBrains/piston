import { belongsTo, hasMany, string } from '../../src/index.js'
import { ApplicationModel } from './application-model.js'
import { Post, User } from './loaded-classes.js'

export class Comment extends ApplicationModel.fields({
  body: string().required(),
  post: belongsTo(() => Post).required(),
  author: belongsTo(() => User),
  parent: belongsTo<Comment>(() => Comment),
}) {
  replies = hasMany(() => Comment, { onDelete: 'delete' })

  async postTitle() {
    const post = await this.post

    return post.title
  }
}
