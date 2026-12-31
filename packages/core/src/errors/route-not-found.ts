import { ApplicationError } from './application-error.js'

export class RouteNotFound extends ApplicationError {
  static status = 404

  constructor() {
    super('Not found.')
  }
}
