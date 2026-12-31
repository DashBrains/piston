export function PostsNew({ form }: { form: Form<Post> }) {
  return (
    <>
      <title>New post</title>
      <h1>New post</h1>
      <PostsForm form={form} action={pathTo(PostsController, 'create')} />
    </>
  )
}
