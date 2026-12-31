export class PostsController extends Controller {
  async index() {
    const title = this.c.req.query('title')

    if (title !== undefined) return Post.create({ title })

    const id = this.c.req.query('id')

    if (id !== undefined) return Post.find(id)

    const table = this.c.req.query('table') ?? 'posts'

    const result = await this.c.env.DB.prepare(
      'SELECT name FROM sqlite_master WHERE name = ?',
    )
      .bind(table)
      .first()

    return { hasTable: result !== null }
  }
}
