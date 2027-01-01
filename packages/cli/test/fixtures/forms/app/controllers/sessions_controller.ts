export class SessionsController extends Controller {
  new(): Promise<Response> {
    return this.render(LoginFields, { form: this.form(LoginForm) })
  }

  async create(): Promise<Response> {
    const login = await this.params.parse(LoginForm)

    if (login.domain === 'locked.test') {
      throw new InvalidInput({ base: ['This account is locked.'] })
    }

    if (login.domain === 'refused.test') {
      await Post.create({ title: 'Refused', email: 'not an address' })
    }

    if (login.domain === 'unknown.test' || login.domain === 'crash.test') {
      const error =
        login.domain === 'crash.test'
          ? new TypeError('The lookup failed.')
          : new InvalidInput({ base: ['Wrong email or password.'] })

      return this.render(
        LoginFields,
        { form: this.form(LoginForm, error) },
        { status: 422 },
      )
    }

    return this.json({ domain: login.domain, remember: login.remember })
  }
}
