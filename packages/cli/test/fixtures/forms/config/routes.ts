export default routes((r) => {
  r.resources(PostsController, (nested) => nested.resources(CommentsController))
  r.resources(SessionsController)
  r.resources(ProfilesController)
  r.get('/copies', PostsController, 'copies')
})
