export class PostsController extends ApplicationController {
  index(): Promise<Response> {
    const post = new Post({ title: '<script>alert(1)</script>', memberId: 1 })

    return this.render(PostsIndex, { post }, { status: 202 })
  }
}
