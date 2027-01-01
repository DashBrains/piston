import { type GeneratedFile } from '../../writer.js'

export const passwordsController: GeneratedFile = {
  path: 'app/controllers/passwords_controller.ts',
  content: `export class PasswordsController extends ApplicationController {
  static before: Before<PasswordsController> = [
    [AuthenticatedController.limitAttempts, { only: ['update'] }],
  ]

  edit() {
    return this.render(ChangePasswordPage, {
      form: this.form(ChangePasswordForm),
    })
  }

  async update() {
    const { currentPassword, password } =
      await this.params.parse(ChangePasswordForm)

    if (!(await this.user.password.matches(currentPassword))) {
      throw new InvalidInput({
        currentPassword: ['The current password is wrong.'],
      })
    }

    await this.user.update({ password })
    await this.session.endOthers()

    return this.redirect('/')
  }
}
`,
}
