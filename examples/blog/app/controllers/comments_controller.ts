export class CommentsController extends ApplicationController {
  async create() {
    const post = await Post.find(this.params.postId)
    const input = await this.params.permit(Comment, 'body')
    const comment = await Comment.create({ ...input, postId: post.id })
    await NotifyAuthorJob.later({ commentId: comment.id })

    return this.redirect(pathTo(PostsController, 'show', post.id))
  }

  /** The form is on the page of the post, so an invalid comment shows that page. */
  override async rescue(error: unknown) {
    if (!this.wantsHtml || !(error instanceof InvalidInput)) {
      return super.rescue(error)
    }

    const post = await Post.include('comments').find(this.params.postId)

    return this.render(
      PostsShow,
      { post, comments: post.comments, form: this.form(Comment) },
      { status: 422 },
    )
  }
}
