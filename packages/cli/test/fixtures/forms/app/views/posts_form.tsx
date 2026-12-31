export function PostsForm({ form }: { form: Form<Post> }) {
  return (
    <form>
      <label htmlFor={form.label('title').htmlFor}>Title</label>
      <input {...form.input('title')} />
      <p {...form.error('title')} />
      <textarea {...form.textarea('body')} rows={10} />
      <input {...form.input('featured')} />
      <input {...form.input('views')} />
      <input {...form.input('score')} />
      <input {...form.input('publishedAt')} />
      <input {...form.input('token')} />
      <input {...form.input('email')} />
      <ul>
        {form.errors().map((error) => (
          <li key={error}>{error}</li>
        ))}
      </ul>
    </form>
  )
}
