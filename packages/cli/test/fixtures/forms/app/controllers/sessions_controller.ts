export class SessionsController extends Controller {
  new(): Promise<Response> {
    return this.render(LoginFields, { form: this.form(LoginForm) })
  }

  async create(): Promise<Response> {
    const login = await this.params.parse(LoginForm)

    return this.json({ domain: login.domain, remember: login.remember })
  }
}
