import { type GeneratedFile } from '../../writer.js'

export const signInForm: GeneratedFile = {
  path: 'app/forms/sign_in_form.ts',
  content: `import * as z from 'zod'

export class SignInForm extends ApplicationForm.fields({
  email: z.email().toLowerCase(),
  password: z.string().min(1),
}) {}
`,
}
