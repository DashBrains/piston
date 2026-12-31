export function PostsEdit({ post }: { post: Post }) {
  return (
    <>
      <title>Edit {post.title}</title>
      <h1>Edit post</h1>
      <PostsForm post={post} />
    </>
  )
}
