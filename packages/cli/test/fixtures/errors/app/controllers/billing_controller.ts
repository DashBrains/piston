export class BillingController extends ApplicationController {
  static errorPage: typeof Controller.errorPage = BillingErrorPage
  static layout: typeof Controller.layout = null

  unavailable() {
    throw new BillingUnavailable('billing')
  }
}
