import { type ZodObject } from 'zod'
import { type ModelConstructor, type ModelInput } from '../params/index.js'
import {
  type ApplicationForm,
  type FormConstructor,
} from './application-form.js'

export type FormSubject =
  FormConstructor | ApplicationForm | ModelConstructor | ModelInput

type SubjectClass = FormConstructor | ModelConstructor

export interface SubjectKey {
  readonly type: SubjectClass
  readonly id: number | undefined
}

export function subjectKey(subject: FormSubject): SubjectKey {
  if (typeof subject === 'function') return { type: subject, id: undefined }

  // Only model instances have record IDs. A form can have a field named id.
  const id = '~input' in subject ? subject.id : undefined

  return {
    type: subject.constructor as SubjectClass,
    id,
  }
}

export function sameSubject(a: SubjectKey, b: SubjectKey): boolean {
  return a.type === b.type && a.id === b.id
}

export interface FormFields {
  readonly schema: ZodObject
  readonly hidden: readonly string[]
  readonly values: object | undefined
  readonly editing: boolean
}

export function readFields(subject: FormSubject, key: SubjectKey): FormFields {
  if ('~schema' in key.type) {
    return {
      schema: key.type['~schema'],
      hidden: [],
      values: typeof subject === 'function' ? undefined : subject,
      editing: false,
    }
  }

  // The model constructor fills the defaults even though create() requires
  // callers to supply fields before saving the record.
  const values =
    typeof subject === 'function' ? Reflect.construct(key.type, []) : subject

  return {
    schema: key.type['~input'](),
    hidden: key.type['~hidden'](),
    values,
    editing: key.id !== undefined,
  }
}
