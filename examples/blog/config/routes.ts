export default routes((r) => {
  r.root(PostsController, 'index')
  r.resources(PostsController, (r) => r.resources(CommentsController))
  r.get('/health', (c) => c.text('ok'))
})
