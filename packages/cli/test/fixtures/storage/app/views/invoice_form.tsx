export function InvoiceForm({
  form,
  note,
}: {
  form: Form<Invoice>
  note?: PublicStoredFile | null
}) {
  return (
    <form method="post" encType="multipart/form-data">
      <input {...form.input('number')} />
      <input {...form.input('pdf')} />
      <p {...form.error('pdf')} />
      <input {...form.input('note')} />
      {note && <a href={note.url()}>Download note</a>}
    </form>
  )
}
