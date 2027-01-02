import { ApplicationError } from './application-error.js'

export class NotAllowed extends ApplicationError {
  static status = 403

  constructor(message = 'You are not allowed to do that.') {
    super(message)
  }
}
