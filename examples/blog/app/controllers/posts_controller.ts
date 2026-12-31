export class PostsController extends ApplicationController {
  async index() {
    const posts = await Post.published().order('publishedAt', 'desc')

    return this.render(PostsIndex, { posts })
  }

  new() {
    return this.render(PostsNew, { form: this.form(Post) })
  }

  async create() {
    const input = await this.params.permit(Post, 'title', 'body', 'publishedAt')
    const post = await Post.create(input)

    return this.redirect(pathTo(PostsController, 'show', post.id))
  }

  async show() {
    const post = await Post.include('comments').find(this.params.id)

    return this.render(PostsShow, {
      post,
      comments: post.comments,
      form: this.form(Comment),
    })
  }

  async edit() {
    const post = await Post.find(this.params.id)

    return this.render(PostsEdit, { post, form: this.form(post) })
  }

  async update() {
    const post = await Post.find(this.params.id)
    const input = await this.params.permit(post, 'title', 'body', 'publishedAt')
    await post.update(input)

    return this.redirect(pathTo(PostsController, 'show', post.id))
  }

  async destroy() {
    const post = await Post.find(this.params.id)
    await post.destroy()

    return this.redirect(pathTo(PostsController, 'index'))
  }
}
