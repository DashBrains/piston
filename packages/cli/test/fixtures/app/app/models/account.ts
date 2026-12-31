import { defaultCurrency } from '../../config/settings'
import { User } from './user'

export class Account extends ApplicationModel {
  static readonly currency: string = defaultCurrency

  // The arrow function runs while the file loads, so User needs its import.
  static readonly owners = ['guest', 'admin'].map((id) => new User(id).id)
}
