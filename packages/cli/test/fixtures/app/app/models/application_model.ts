export abstract class ApplicationModel<Id = number> {
  constructor(readonly id: Id) {}

  static kinds(): string[] {
    return [Post.name, User.name]
  }
}
