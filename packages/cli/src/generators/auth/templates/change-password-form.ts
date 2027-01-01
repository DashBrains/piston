import { type GeneratedFile } from '../../writer.js'

export const changePasswordForm: GeneratedFile = {
  path: 'app/forms/change_password_form.ts',
  content: `import * as z from 'zod'

export class ChangePasswordForm extends ApplicationForm.fields({
  currentPassword: z.string().min(1),
  password: z.string().min(1),
}) {}
`,
}
