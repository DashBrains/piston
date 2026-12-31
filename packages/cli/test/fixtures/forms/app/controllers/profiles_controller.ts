export class ProfilesController extends Controller {
  new(): Promise<Response> | Response {
    if (this.c.req.query('case') === 'plain') return new Response('No form')

    return this.render(ProfileFields, { form: this.form(ProfileForm) })
  }

  async create(): Promise<Response> {
    const { name } = await this.params.parse(ProfileForm)

    return this.json({ name })
  }
}
