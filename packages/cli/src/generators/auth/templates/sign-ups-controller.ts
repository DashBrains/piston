import { type GeneratedFile } from '../../writer.js'

export const signUpsController: GeneratedFile = {
  path: 'app/controllers/sign_ups_controller.ts',
  content: `export class SignUpsController extends ApplicationController {
  static skipBefore: Before<SignUpsController> = [
    [AuthenticatedController.requireUser, { only: ['new', 'create'] }],
  ]

  static before: Before<SignUpsController> = [
    [AuthenticatedController.limitAttempts, { only: ['create'] }],
  ]

  new() {
    return this.render(SignUpPage, {
      form: this.form(User),
      returnTo: this.returnTo,
    })
  }

  async create() {
    const user = await User.create(
      await this.params.permit(User, 'email', 'password'),
    )

    await Session.start(user, this.cookies)

    return this.redirect(this.returnTo)
  }
}
`,
}
