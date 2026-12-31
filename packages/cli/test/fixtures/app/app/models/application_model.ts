export abstract class ApplicationModel<Id = number> {
  static label: string

  static {
    // A local name, not the class that extends this one.
    const { Invoice } = { Invoice: 'nobody' }
    this.label = Invoice
  }

  constructor(readonly id: Id) {}

  static kinds(): string[] {
    return [Post.name, User.name]
  }
}
