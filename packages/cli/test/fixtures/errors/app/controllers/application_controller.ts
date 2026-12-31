export class ApplicationController extends Controller {
  static layout: typeof Controller.layout = ApplicationLayout
  static errorPage: typeof Controller.errorPage = ApplicationErrorPage
  static before: Before = [
    [(controller) => controller.c.header('x-action-hook', 'ran')],
  ]

  rescue(error: unknown): Response | Promise<Response> {
    this.c.header('x-rescue', 'application')

    if (error instanceof RouteNotFound && this.c.req.path === '/moved') {
      return this.redirect('/')
    }

    return super.rescue(error)
  }
}
