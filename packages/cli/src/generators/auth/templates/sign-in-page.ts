import { type GeneratedFile } from '../../writer.js'

export function signInPage(signUp: boolean): GeneratedFile {
  const header = signUp
    ? `export function SignInPage({
  form,
  returnTo,
}: {
  form: Form<SignInForm>
  returnTo: string
}) {`
    : `export function SignInPage({ form }: { form: Form<SignInForm> }) {`

  const link = signUp
    ? `
      <p>
        <a href={\`/sign-up?\${new URLSearchParams({ return_to: returnTo })}\`}>
          Sign up
        </a>
      </p>`
    : ''

  return {
    path: 'app/views/sign_in_page.tsx',
    content: `${header}
  return (
    <>
      <title>Sign in</title>
      <h1>Sign in</h1>
      <form method="post">
        <p role="alert" {...form.error('base')} />
        <div>
          <label {...form.label('email')}>Email</label>
          <input {...form.input('email')} autocomplete="username" />
          <p {...form.error('email')} />
        </div>
        <div>
          <label {...form.label('password')}>Password</label>
          <input {...form.input('password')} autocomplete="current-password" />
          <p {...form.error('password')} />
        </div>
        <button type="submit">Sign in</button>
      </form>${link}
    </>
  )
}
`,
  }
}
