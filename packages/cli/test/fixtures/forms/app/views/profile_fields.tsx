export function ProfileFields({ form }: { form: Form<ProfileForm> }) {
  return (
    <form>
      <input {...form.input('name')} />
      <input {...form.input('motto')} />
      <input {...form.input('alias')} />
      <input {...form.input('nickname')} />
      <select {...form.select('newsletter')}>
        <option {...form.option('newsletter', '')}>Choose</option>
        <option {...form.option('newsletter', true)}>Yes</option>
      </select>
      <select {...form.select('role')}>
        <option {...form.option('role', '')}>Choose</option>
        <option {...form.option('role', 'user')}>User</option>
      </select>
      <select {...form.select('tags')} multiple>
        <option {...form.option('tags', 'news')}>News</option>
      </select>
      <input {...form.input('photo')} />
      <p {...form.error('photo')} />
    </form>
  )
}
