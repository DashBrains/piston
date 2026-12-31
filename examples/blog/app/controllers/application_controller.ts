export class ApplicationController extends Controller {
  static layout: typeof Controller.layout = ApplicationLayout
  static errorPage: typeof Controller.errorPage = ErrorPage
}
