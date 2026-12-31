import * as z from 'zod'

export class LoginForm extends ApplicationForm.fields(
  z
    .object({
      email: z.email(),
      accountURL: z.url().optional(),
      password: z.string().min(8),
      remember: z.boolean().default(true),
      role: z.enum(['admin', 'user']).default('user'),
      groups: z.array(z.enum(['staff', 'guests'])).default([]),
      attachment: z.file().optional(),
    })
    .refine(({ email, password }) => email !== password, {
      message: 'Use a different password.',
    }),
) {
  get domain(): string {
    return this.email.split('@')[1] ?? ''
  }
}
