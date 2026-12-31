import * as z from 'zod'

export class Post extends ApplicationModel.fields({
  title: string().required().max(20),
  email: string().required().check(z.email().toLowerCase()),
  body: text(),
  status: string()
    .check(z.enum(['draft', 'published']))
    .default('draft'),
  views: integer().default(0),
  score: float(),
  featured: boolean().default(false),
  publishedAt: datetime(),
  author: belongsTo(() => Author).required(),
  editor: belongsTo(() => Author),
}) {}
