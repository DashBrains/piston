import { type GeneratedFile } from '../../writer.js'

export const changePasswordPage: GeneratedFile = {
  path: 'app/views/change_password_page.tsx',
  content: `export function ChangePasswordPage({
  form,
}: {
  form: Form<ChangePasswordForm>
}) {
  return (
    <>
      <title>Change password</title>
      <h1>Change password</h1>
      <form method="post">
        <input type="hidden" name="_method" value="PATCH" />
        <p role="alert" {...form.error('base')} />
        <div>
          <label {...form.label('currentPassword')}>Current password</label>
          <input
            {...form.input('currentPassword')}
            autocomplete="current-password"
          />
          <p {...form.error('currentPassword')} />
        </div>
        <div>
          <label {...form.label('password')}>New password</label>
          <input {...form.input('password')} autocomplete="new-password" />
          <p {...form.error('password')} />
        </div>
        <button type="submit">Change password</button>
      </form>
    </>
  )
}
`,
}
