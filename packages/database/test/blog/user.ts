import * as z from 'zod'
import { hasMany, string } from '../../src/index.js'
import { ApplicationModel } from './application-model.js'
import { Comment } from './loaded-classes.js'

export class User extends ApplicationModel.fields({
  name: string().required(),
  email: string().unique().check(z.email().toLowerCase()),
}) {
  comments = hasMany(() => Comment)
}
