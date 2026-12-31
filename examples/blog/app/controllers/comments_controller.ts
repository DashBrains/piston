export class CommentsController extends ApplicationController {
  async create() {
    const post = await Post.find(this.params.postId)
    const input = await this.params.permit(Comment, 'body')
    await Comment.create({ ...input, postId: post.id })

    return this.redirect(pathTo(PostsController, 'show', post.id))
  }
}
