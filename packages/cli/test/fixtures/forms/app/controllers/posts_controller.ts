import { HTTPException } from 'hono/http-exception'
import * as z from 'zod'

export class PostsController extends Controller {
  static override before: Before<PostsController> = [
    [
      (controller) => {
        controller.#shared++
      },
    ],
    [(controller) => controller.#beforeNew(), { only: ['new'] }],
    [(controller) => controller.#requirePin(), { only: ['edit', 'update'] }],
  ]

  #shared = 0
  #creating = false

  async #requirePin(): Promise<void> {
    if (this.c.req.query('case') !== 'pin') return

    await this.params.parse(PinForm)
  }

  #beforeNew(): Response | undefined {
    this.c.header('x-shared-hook', String(this.#shared))
    this.c.header('x-new-hook', this.#creating ? 'after-create' : 'get')

    if (this.c.req.query('case') === 'hook') {
      this.c.header('cache-control', 'public, max-age=3600')

      return this.c.text('Stopped', 403)
    }
  }

  new(): Promise<Response> | Response {
    const scenario = this.c.req.query('case')

    if (scenario === 'unused') return this.c.text('No form')
    if (scenario === 'wrong-form')
      return this.render(LoginFields, { form: this.form(LoginForm) })
    if (scenario === 'redirect') return this.redirect('/posts/new')
    if (scenario === 'error') throw new HTTPException(429, { message: 'Wait.' })

    if (scenario === 'status') {
      this.c.header('vary', 'Cookie')

      return this.render(PostsForm, { form: this.form(Post) }, { status: 409 })
    }

    this.c.header('cache-control', 'public, max-age=3600')

    return this.render(PostsForm, { form: this.form(Post) })
  }

  async create(): Promise<Response> {
    this.#creating = true
    this.c.status(201)
    this.c.header('cache-control', 'public, max-age=3600')
    const scenario = this.c.req.query('case')

    if (scenario === 'plain') {
      await this.params.parse(z.object({ email: z.email() }))
    }

    if (scenario === 'two-calls') {
      const title = await this.params.permit(Post, 'title')
      const body = await this.params.permit(Post, 'body')
      await Post.create({ ...title, ...body })
    }

    if (scenario === 'unpermitted-error') {
      const input = await this.params.permit(Post, 'body')
      await Post.create({ ...input, title: '' })
    }

    try {
      const input = await this.params.permit(
        Post,
        'title',
        'body',
        'featured',
        'score',
        'publishedAt',
        'token',
      )

      if (scenario === 'other-model')
        await Comment.create({ body: '', postId: 0 })

      await Post.create(input)

      return this.redirect('/posts/new')
    } catch (error) {
      if (scenario === 'catch') {
        return this.render(
          PostsForm,
          { form: this.form(Post, error) },
          { status: 400 },
        )
      }

      throw error
    }
  }

  async edit(): Promise<Response> {
    this.c.header('x-edit', 'ran')
    const post = await Post.find(this.params.id)

    return this.render(PostsForm, { form: this.form(post) })
  }

  copies(): Promise<Response> {
    return this.render(PostCopies, {
      first: this.form(Post),
      second: this.form(Post),
    })
  }

  async update(): Promise<Response> {
    const post = await Post.find(this.params.id)
    const scenario = this.c.req.query('case')
    const input = await this.params.permit(post, 'title', 'score', 'featured')

    if (scenario === 'other-record') {
      const other = await Post.find(this.c.req.query('other') ?? '')
      await other.update({ title: input.title })
    }

    try {
      await post.update(input)
    } catch (error) {
      if (scenario === 'catch') {
        return this.render(
          PostsForm,
          { form: this.form(post, error) },
          { status: 400 },
        )
      }

      throw error
    }

    return this.redirect('/posts/new')
  }
}
