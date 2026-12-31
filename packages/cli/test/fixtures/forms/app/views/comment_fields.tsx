export function CommentFields({
  form,
  post,
}: {
  form: Form<Comment>
  post: Form<Post>
}) {
  return (
    <>
      <form>
        <textarea {...form.textarea('body')} />
        <p {...form.error('body')} />
      </form>
      <PostsForm form={post} />
    </>
  )
}
