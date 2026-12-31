import { type ContentfulStatusCode } from 'hono/utils/http-status'

/** An error whose message is safe to show to the visitor. */
export class ApplicationError extends Error {
  // A subclass's unannotated static field widens to number.
  static status = 422 satisfies ContentfulStatusCode

  constructor(message?: string, options?: ErrorOptions) {
    super(message, options)
    this.name = this.constructor.name
  }
}
