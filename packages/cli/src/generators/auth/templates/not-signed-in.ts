import { type GeneratedFile } from '../../writer.js'

export const notSignedIn: GeneratedFile = {
  path: 'app/errors/not_signed_in.ts',
  content: `export class NotSignedIn extends ApplicationError {
  static status = 401

  constructor() {
    super('Sign in to continue.')
  }
}
`,
}
