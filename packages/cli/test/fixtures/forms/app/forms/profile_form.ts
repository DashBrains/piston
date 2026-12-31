import * as z from 'zod'

export class ProfileForm extends ApplicationForm.fields({
  name: z.string().min(3),
  motto: z.string(),
  alias: z
    .string()
    .transform((value) => value || 'anonymous')
    .pipe(z.string().min(1)),
  nickname: z.string().nullable(),
  newsletter: z.boolean(),
  role: z.enum(['admin', 'user']),
  tags: z.array(z.enum(['news', 'tech'])).default(['news']),
  photo: z.file(),
}) {}
