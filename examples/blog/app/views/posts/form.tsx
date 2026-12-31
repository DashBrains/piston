export function PostsForm({
  form,
  action,
  method,
}: {
  form: Form<Post>
  action: string
  method?: 'PATCH'
}) {
  return (
    <form action={action} method="post">
      {method && <input type="hidden" name="_method" value={method} />}
      <div>
        <label {...form.label('title')}>Title</label>
        <input {...form.input('title')} />
        <p {...form.error('title')} />
      </div>
      <div>
        <label {...form.label('body')}>Body</label>
        <textarea {...form.textarea('body')} rows={10} />
        <p {...form.error('body')} />
      </div>
      <div>
        <label {...form.label('publishedAt')}>
          Publication date and time (UTC). Leave blank to save a draft.
        </label>
        <input {...form.input('publishedAt')} />
        <p {...form.error('publishedAt')} />
      </div>
      <button type="submit">Save post</button>
    </form>
  )
}
