export class BlogPostsController extends Controller {
  static before: Before<BlogPostsController> = [
    [
      (controller) => controller.c.header('x-before', 'index'),
      { only: ['index'] },
    ],
  ]

  index() {
    return { path: pathTo(BlogPostsController, 'index') }
  }
}
