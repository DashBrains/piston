// Refers to its own subclass, which a plain import cannot do.
export class ApplicationController extends Controller {
  homeName(): string {
    return HomeController.name
  }
}
