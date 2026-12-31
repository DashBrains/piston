import * as z from 'zod'

export async function formTypes(
  controller: Controller,
  post: Post,
): Promise<void> {
  const modelClass: Form<Post> = controller.form(Post)
  const record: Form<Post> = controller.form(post)

  const login = new LoginForm({
    email: 'ada@example.test',
    password: 'secret passphrase',
    remember: true,
    role: 'user',
    groups: [],
  })

  const input: LoginForm = await controller.params.parse(LoginForm)
  const formClass: Form<LoginForm> = controller.form(LoginForm)
  const formInstance: Form<LoginForm> = controller.form(login)
  const values = await controller.params.parse(z.object({ email: z.string() }))
  const email: string = values.email
  const domain: string = input.domain

  modelClass.input('title')
  record.textarea('body')
  formClass.errors('base')
  formInstance.option('role', 'user')

  // @ts-expect-error Forms expose schema fields only.
  record.input('id')
  // @ts-expect-error Fields are checked on form classes, too.
  formClass.label('noSuchField')
  // @ts-expect-error A form method is not a field.
  formInstance.input('domain')
  // @ts-expect-error A form's constructor checks the field types.
  new LoginForm({ ...login, email: 123 })

  // @ts-expect-error A second call would drop the fields of the first.
  void LoginForm.fields

  void [email, domain]
}
