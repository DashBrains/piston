export class HomeController extends ApplicationController {
  greeting = new Greeting()

  index() {
    return {
      greeting: this.greeting.for(User.guest()),
      home: this.homeName(),
      invoice: Invoice.name,
    }
  }
}
