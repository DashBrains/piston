export function PostsEdit({ post, form }: { post: Post; form: Form<Post> }) {
  return (
    <>
      <title>Edit {post.title}</title>
      <h1>Edit post</h1>
      <PostsForm
        form={form}
        action={pathTo(PostsController, 'update', post.id)}
        method="PATCH"
      />
    </>
  )
}
