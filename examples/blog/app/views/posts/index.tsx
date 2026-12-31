export function PostsIndex({ posts }: { posts: readonly Post[] }) {
  return (
    <>
      <title>Posts</title>
      <h1>Posts</h1>
      <p>
        <a href={pathTo(PostsController, 'new')}>New post</a>
      </p>
      {posts.length === 0 ? (
        <p>No posts have been published yet.</p>
      ) : (
        <ul>
          {posts.map((post) => (
            <li key={post.id}>
              <a href={pathTo(PostsController, 'show', post.id)}>
                {post.title}
              </a>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
