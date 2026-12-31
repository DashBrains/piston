import { Model, string, text } from '@pistonjs/database'

type RequiredString = ReturnType<ReturnType<typeof string>['required']>
type RequiredText = ReturnType<ReturnType<typeof text>['required']>

const fields: {
  objectClass: RequiredString
  uuid: RequiredString
  lookup: RequiredText
  lookupKey: RequiredText
  state: RequiredString
} = {
  objectClass: string().required(),
  uuid: string().required().unique(),
  lookup: text().required(),
  lookupKey: text().required().unique(),
  state: string().required(),
}

const RegistryModel: ReturnType<
  typeof Model.fields<typeof Model, typeof fields>
> = Model.fields(fields)

export const registryTable = 'registered_objects'

/** The D1 record for an object registered with static lookup. */
export class RegisteredObject extends RegistryModel {
  static override readonly tableName = registryTable
}
