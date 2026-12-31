export function PostsForm({ post }: { post?: Post }) {
  const action = post
    ? pathTo(PostsController, 'update', post.id)
    : pathTo(PostsController, 'create')

  return (
    <form action={action} method="post">
      {post && <input type="hidden" name="_method" value="PATCH" />}
      <p>
        <label htmlFor="title">Title</label>
        <input id="title" name="title" value={post?.title} required />
      </p>
      <p>
        <label htmlFor="body">Body</label>
        <textarea id="body" name="body" rows={10}>
          {post?.body}
        </textarea>
      </p>
      <p>
        <label htmlFor="published-at">Publication date and time (UTC)</label>
        <input
          id="published-at"
          name="publishedAt"
          type="datetime-local"
          step="any"
          value={post?.publishedAt?.toISOString().slice(0, -1)}
          aria-describedby="publication-help"
        />
        <small id="publication-help">Leave blank to save a draft.</small>
      </p>
      <button type="submit">Save post</button>
    </form>
  )
}
