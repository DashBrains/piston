export class User extends ApplicationModel<string> {
  static guest(): User {
    return new User('guest')
  }

  posts(): Post[] {
    return [new Post(1)]
  }
}
