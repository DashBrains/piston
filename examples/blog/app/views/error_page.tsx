export function ErrorPage({
  status,
  message,
}: {
  status: number
  message: string
}) {
  return (
    <>
      <title>{message}</title>
      <h1>{message}</h1>
      <p>Error {status}</p>
      <p>
        <a href={pathTo(PostsController, 'index')}>All posts</a>
      </p>
    </>
  )
}
