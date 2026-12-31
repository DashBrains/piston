export function BillingErrorPage({
  status,
  message,
}: {
  status: number
  message: string
}) {
  return (
    <article>
      <h1>Billing error {status}</h1>
      <p>{message}</p>
    </article>
  )
}
