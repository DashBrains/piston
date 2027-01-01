export function LoginFields({ form }: { form: Form<LoginForm> }) {
  return (
    <form>
      <input {...form.input('email')} />
      <input {...form.input('accountURL')} />
      <input {...form.input('password')} />
      <input {...form.input('remember')} />
      <input {...form.input('attachment')} />
      <select {...form.select('role')}>
        <option {...form.option('role', 'admin')}>Admin</option>
        <option {...form.option('role', 'user')}>User</option>
      </select>
      <select {...form.select('groups')} multiple>
        <option {...form.option('groups', 'staff')}>Staff</option>
        <option {...form.option('groups', 'guests')}>Guests</option>
      </select>
      <p {...form.error('base')} />
      <p {...form.error('email')} />
      <p>{form.value('password')}</p>
      <textarea {...form.textarea('password')} />
    </form>
  )
}
