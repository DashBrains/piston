export class BrokenPageController extends ApplicationController {
  static errorPage: typeof Controller.errorPage = () => {
    throw new Error('Error page failed.')
  }

  limit() {
    throw new PlanLimitReached('page')
  }
}
