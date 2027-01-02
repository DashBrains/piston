import { type GeneratedFile } from '../../writer.js'

export function sessionsController(signUp: boolean): GeneratedFile {
  const newAction = signUp
    ? `  new() {
    return this.render(SignInPage, {
      form: this.form(SignInForm),
      returnTo: this.returnTo,
    })
  }`
    : `  new() {
    return this.render(SignInPage, { form: this.form(SignInForm) })
  }`

  return {
    path: 'app/controllers/sessions_controller.ts',
    content: `export class SessionsController extends ApplicationController {
  static skipBefore: Before<SessionsController> = [
    [AuthenticatedController.requireUser, { only: ['new', 'create'] }],
  ]

  static before: Before<SessionsController> = [
    [AuthenticatedController.limitAttempts, { only: ['create'] }],
  ]

${newAction}

  async create() {
    const { email, password } = await this.params.parse(SignInForm)
    const user = await User.authenticateBy({ email, password })

    if (!user)
      throw new InvalidInput({ base: ['The email or password is wrong.'] })

    await Session.start(user, this.cookies)

    return this.redirect(this.returnTo)
  }

  async destroy() {
    await this.session.end(this.cookies)

    return this.redirect('/sign-in')
  }
}
`,
  }
}
