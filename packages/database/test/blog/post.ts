import * as z from 'zod'
import {
  belongsTo,
  boolean,
  datetime,
  hasMany,
  integer,
  string,
} from '../../src/index.js'
import { ApplicationModel } from './application-model.js'
import { Comment, User } from './loaded-classes.js'

export class Post extends ApplicationModel.fields({
  title: string().required().min(2).max(20),
  status: string()
    .check(z.enum(['draft', 'published']))
    .default('draft'),
  views: integer().min(0),
  featured: boolean(),
  publishedAt: datetime(),
  author: belongsTo(() => User),
  // Comment belongs to Post too, so this one names its type.
  bestComment: belongsTo<Comment>(() => Comment),
}) {
  comments = hasMany(() => Comment, { onDelete: 'delete' })

  static published() {
    return this.where({ publishedAt: { not: null } })
  }

  async firstComment() {
    const [comment] = await this.comments

    return comment
  }
}
