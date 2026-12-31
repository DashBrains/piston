export class BlogPostsController extends Controller {
  static before: Before<BlogPostsController> = [
    [
      (controller) => controller.c.header('x-before', 'index'),
      { only: ['index'] },
    ],
  ]

  index(): { path: string } {
    return { path: pathTo(BlogPostsController, 'index') }
  }
}
