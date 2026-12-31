export class Member extends Model.fields({
  name: string().required(),
  passwordHash: string().hidden().required().min(3),
}) {}
