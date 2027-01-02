import { type GeneratedFile } from '../../writer.js'

export const authenticatedController: GeneratedFile = {
  path: 'app/controllers/authenticated_controller.ts',
  content: `export class AuthenticatedController extends Controller {
  static before: Before = [[AuthenticatedController.requireUser]]

  #session?: Session | null
  #user: User | null = null

  /** The signed-in user. Use findUser() where signing in is optional. */
  get user(): User {
    if (!this.#user) throw new NotSignedIn()

    return this.#user
  }

  protected get session(): Session {
    if (!this.#session) throw new NotSignedIn()

    return this.#session
  }

  /** The address to open after signing in. It always stays on this site. */
  protected get returnTo(): string {
    const { url } = this.c.req
    const target = URL.parse(this.c.req.query('return_to') || '/', url)

    return target?.origin === new URL(url).origin &&
      !target.pathname.startsWith('//')
      ? target.pathname + target.search + target.hash
      : '/'
  }

  /** Loads the user on a page that can also be visited signed out. */
  async findUser(): Promise<User | null> {
    if (this.#session === undefined) {
      this.#session = await Session.current(this.cookies)
      this.#user = (await this.#session?.user) ?? null
    }

    return this.#user
  }

  static async requireUser(controller: AuthenticatedController): Promise<void> {
    if (!(await controller.findUser())) throw new NotSignedIn()
  }

  /** Stops a visitor after 10 attempts in a minute. */
  static async limitAttempts(controller: Controller): Promise<void> {
    const { c, visitorNetwork } = controller
    const { success } = await c.env.SIGN_IN_LIMIT.limit({ key: visitorNetwork })

    if (!success) throw new TooManyAttempts()
  }

  override rescue(error: unknown): Response | Promise<Response> {
    if (!(error instanceof NotSignedIn) || !this.wantsHtml)
      return super.rescue(error)

    if (this.c.req.method !== 'GET') return this.redirect('/sign-in')

    const { pathname, search } = new URL(this.c.req.url)
    const query = new URLSearchParams({ return_to: pathname + search })

    return this.redirect(\`/sign-in?\${query}\`)
  }
}
`,
}
