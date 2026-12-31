export default routes((r) => {
  r.resources(PostsController, (nested) => nested.resources(CommentsController))
  r.resources(SessionsController)
  r.get('/copies', PostsController, 'copies')
})
