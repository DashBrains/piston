import * as z from 'zod'

export class Post extends Model.fields({
  title: string().required().min(3).unique(),
  body: text(),
  token: string().hidden(),
  email: string().check(z.email()),
  featured: boolean().required().default(true),
  views: integer().required().default(0),
  score: float(),
  publishedAt: datetime(),
}) {}
