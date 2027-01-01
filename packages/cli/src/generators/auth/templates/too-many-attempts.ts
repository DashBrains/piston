import { type GeneratedFile } from '../../writer.js'

export const tooManyAttempts: GeneratedFile = {
  path: 'app/errors/too_many_attempts.ts',
  content: `export class TooManyAttempts extends ApplicationError {
  static status = 429

  constructor() {
    super('Too many attempts. Try again in a minute.')
  }
}
`,
}
