export class CommentsController extends Controller {
  new(): Promise<Response> {
    return this.render(CommentFields, {
      form: this.form(Comment),
      post: this.form(Post),
    })
  }

  async create(): Promise<Comment> {
    const input = await this.params.permit(Comment, 'body', 'postId')

    return Comment.create(input)
  }

  override rescue(error: unknown): Response | Promise<Response> {
    if (
      error instanceof InvalidInput &&
      this.c.req.query('case') === 'rescue'
    ) {
      const page = this.form(Comment)

      return this.c.text(page.errors('body').join(' '), 409)
    }

    return super.rescue(error)
  }
}
