export async function PostsIndex({ post }: { post: Post }) {
  const title = await Promise.resolve('Posts')

  return (
    <>
      <title>{title}</title>
      <meta name="description" content="The posts" />
      {}
      <PostsForm post={post} />
    </>
  )
}
