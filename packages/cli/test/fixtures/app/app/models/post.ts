export class Post extends ApplicationModel {
  static readonly owner = User

  author(): User {
    return User.guest()
  }
}
