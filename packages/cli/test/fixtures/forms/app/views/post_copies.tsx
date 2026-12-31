export function PostCopies({
  first,
  second,
}: {
  first: Form<Post>
  second: Form<Post>
}) {
  return (
    <>
      <PostsForm form={first} />
      <PostsForm form={second} />
    </>
  )
}
