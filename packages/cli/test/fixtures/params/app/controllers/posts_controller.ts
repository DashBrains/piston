export class PostsController extends Controller {
  async index() {
    return Post.create(
      await this.params.permit(Post, 'title', 'email', 'authorId'),
    )
  }
}
