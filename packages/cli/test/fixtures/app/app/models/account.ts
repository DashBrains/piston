import { User } from './user'

export class Account extends ApplicationModel {
  // The arrow function runs while the file loads, so User needs its import.
  static readonly owners = ['guest', 'admin'].map((id) => new User(id).id)
}
