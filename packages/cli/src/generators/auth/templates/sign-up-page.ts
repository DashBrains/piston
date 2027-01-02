import { type GeneratedFile } from '../../writer.js'

export const signUpPage: GeneratedFile = {
  path: 'app/views/sign_up_page.tsx',
  content: `export function SignUpPage({
  form,
  returnTo,
}: {
  form: Form<User>
  returnTo: string
}) {
  return (
    <>
      <title>Sign up</title>
      <h1>Sign up</h1>
      <form method="post">
        <p role="alert" {...form.error('base')} />
        <div>
          <label {...form.label('email')}>Email</label>
          <input {...form.input('email')} autocomplete="username" />
          <p {...form.error('email')} />
        </div>
        <div>
          <label {...form.label('password')}>Password</label>
          <input {...form.input('password')} autocomplete="new-password" />
          <p {...form.error('password')} />
        </div>
        <button type="submit">Sign up</button>
      </form>
      <p>
        <a href={\`/sign-in?\${new URLSearchParams({ return_to: returnTo })}\`}>
          Sign in
        </a>
      </p>
    </>
  )
}
`,
}
