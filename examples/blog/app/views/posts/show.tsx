export function PostsShow({
  post,
  comments,
  form,
}: {
  post: Post
  comments: readonly Comment[]
  form: Form<Comment>
}) {
  return (
    <>
      <title>{post.title}</title>
      <article>
        <h1>{post.title}</h1>
        {post.body && <p>{post.body}</p>}
      </article>
      <p>
        <a href={pathTo(PostsController, 'edit', post.id)}>Edit post</a>
      </p>
      <form action={pathTo(PostsController, 'destroy', post.id)} method="post">
        <input type="hidden" name="_method" value="DELETE" />
        <button type="submit">Delete post</button>
      </form>
      <section id="comments" aria-labelledby="comments-heading">
        <h2 id="comments-heading">Comments</h2>
        {comments.length === 0 ? (
          <p>There are no comments yet.</p>
        ) : (
          <ul>
            {comments.map((comment) => (
              <li key={comment.id}>{comment.body}</li>
            ))}
          </ul>
        )}
        <form
          action={pathTo(CommentsController, 'create', post.id)}
          method="post"
        >
          <div>
            <label {...form.label('body')}>Comment</label>
            <textarea {...form.textarea('body')} rows={4} />
            <p {...form.error('body')} />
          </div>
          <button type="submit">Add comment</button>
        </form>
      </section>
    </>
  )
}
