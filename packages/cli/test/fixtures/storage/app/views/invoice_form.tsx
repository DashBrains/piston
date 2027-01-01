export function InvoiceForm({ form }: { form: Form<Invoice> }) {
  return (
    <form method="post" encType="multipart/form-data">
      <input {...form.input('number')} />
      <input {...form.input('pdf')} />
      <p {...form.error('pdf')} />
      <input {...form.input('note')} />
    </form>
  )
}
