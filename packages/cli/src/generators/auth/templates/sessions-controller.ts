import { type GeneratedFile } from '../../writer.js'

export const sessionsController: GeneratedFile = {
  path: 'app/controllers/sessions_controller.ts',
  content: `export class SessionsController extends ApplicationController {
  static skipBefore: Before<SessionsController> = [
    [AuthenticatedController.requireUser, { only: ['new', 'create'] }],
  ]

  static before: Before<SessionsController> = [
    [AuthenticatedController.limitAttempts, { only: ['create'] }],
  ]

  new() {
    return this.render(SignInPage, { form: this.form(SignInForm) })
  }

  async create() {
    const { email, password } = await this.params.parse(SignInForm)
    const user = await User.authenticateBy({ email, password })

    if (!user)
      throw new InvalidInput({ base: ['The email or password is wrong.'] })

    await Session.start(user, this.cookies)

    // The destination comes from the address, so it must stay on this site.
    const { url } = this.c.req
    const target = URL.parse(this.c.req.query('return_to') || '/', url)

    return this.redirect(
      target?.origin === new URL(url).origin ? target.href : '/',
    )
  }

  async destroy() {
    await this.session.end(this.cookies)

    return this.redirect('/sign-in')
  }
}
`,
}
