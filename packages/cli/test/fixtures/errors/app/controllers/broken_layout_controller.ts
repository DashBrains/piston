export class BrokenLayoutController extends ApplicationController {
  static layout: typeof Controller.layout = () => {
    throw new Error('Error layout failed.')
  }

  limit() {
    throw new PlanLimitReached('layout')
  }
}
