export class EchoController extends Controller {
  async show() {
    const contentType = this.c.req.header('content-type') ?? ''
    let body: unknown = null

    if (contentType.includes('application/json')) {
      body = await this.c.req.json()
    } else if (contentType.includes('multipart/form-data')) {
      const form = await this.c.req.formData()
      const entries: Record<string, unknown> = {}

      for (const [key, value] of form.entries()) {
        entries[key] =
          value instanceof File
            ? { name: value.name, type: value.type, text: await value.text() }
            : value
      }

      body = entries
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      body = Object.fromEntries(new URLSearchParams(await this.c.req.text()))
    }

    return this.json({
      method: this.c.req.method,
      accept: this.c.req.header('accept') ?? null,
      contentType: contentType || null,
      query: this.c.req.query('q') ?? null,
      body,
      cookies: {
        session: (await this.cookies.signed.get('session')) ?? null,
        theme: this.cookies.get('theme') ?? null,
        deleted: this.cookies.get('deleted') ?? null,
        extra: this.cookies.get('extra') ?? null,
        note: this.cookies.get('note') ?? null,
        empty: this.cookies.get('empty') ?? null,
      },
    })
  }
}
