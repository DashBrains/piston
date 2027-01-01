export class Message extends ApplicationModel.fields({
  userId: string().required(),
  body: string().required(),
  secret: string().required().hidden(),
  marked: boolean().default(false),
}) {}
