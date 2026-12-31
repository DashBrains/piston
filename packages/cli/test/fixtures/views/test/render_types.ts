export function checkRender(controller: Controller, post: Post): void {
  void controller.render(PostsIndex, { post }, { status: 202 })
  void controller.render(Plain)

  // @ts-expect-error The view requires props.
  void controller.render(PostsIndex)
  // @ts-expect-error The view requires a post.
  void controller.render(PostsIndex, {})
  // @ts-expect-error The post prop has the wrong type.
  void controller.render(PostsIndex, { post: 'title' })
  // @ts-expect-error The view does not declare a draft prop.
  void controller.render(PostsIndex, { post, draft: true })
  // @ts-expect-error The view does not declare any props.
  void controller.render(Plain, { post })
  // @ts-expect-error An action cannot name a response helper.
  routes((r) => r.root(PostsController, 'render'))
}
