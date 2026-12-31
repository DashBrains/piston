export class PlainController extends ApplicationController {
  static errorPage: typeof Controller.errorPage = null

  badQuery() {
    throw new ApplicationError('<script>alert(1)</script>')
  }
}
