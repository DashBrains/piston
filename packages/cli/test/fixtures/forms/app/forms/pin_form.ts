import * as z from 'zod'

export class PinForm extends ApplicationForm.fields({
  pin: z.string().length(4),
}) {}
