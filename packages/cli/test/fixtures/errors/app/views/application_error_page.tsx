export function ApplicationErrorPage({
  status,
  message,
}: {
  status: number
  message: string
}) {
  return (
    <article>
      <h1>Application error {status}</h1>
      <p>{message}</p>
    </article>
  )
}
