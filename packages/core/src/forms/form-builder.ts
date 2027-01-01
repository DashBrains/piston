import { type core } from 'zod'
import {
  acceptsList,
  emptyValue,
  holdsFile,
  isBlankFile,
} from '../params/index.js'
import {
  acceptsEmptyText,
  fieldText,
  fileAccept,
  initialValue,
  inputStep,
  inputType,
  isChecked,
  isList,
  isPassword,
  readableName,
} from './field.js'
import { type FormFields } from './subject.js'
import { type Submission } from './submissions.js'

type FieldName<Subject> = Extract<
  Subject extends { readonly '~fields': infer Values }
    ? keyof Values
    : Subject extends { update(values: infer Values): Promise<void> }
      ? keyof Values
      : never,
  string
>

type ErrorName<Subject> = FieldName<Subject> | 'base'

interface Control {
  readonly id: string
  readonly name: string
  readonly required: boolean
  readonly 'aria-invalid'?: 'true'
  readonly 'aria-describedby'?: string
}

interface Input extends Control {
  readonly type: string
  readonly accept?: string
  readonly step?: 'any'
  readonly value?: string
  readonly checked?: boolean
}

/** Field values and attributes for a view of a new or existing subject. */
export interface Form<Subject> {
  label(name: FieldName<Subject>): { readonly htmlFor: string }
  input(name: FieldName<Subject>): Input
  textarea(
    name: FieldName<Subject>,
  ): Control & { readonly children: string | undefined }
  select(name: FieldName<Subject>): Control
  option(
    name: FieldName<Subject>,
    value: string | number | boolean,
  ): { readonly value: string; readonly selected: boolean }
  value(name: FieldName<Subject>): string | undefined
  errors(name?: ErrorName<Subject>): readonly string[]
  error(name: ErrorName<Subject>): {
    readonly id: string
    readonly children: string
    readonly hidden: boolean
  }
}

export class FormBuilder<Subject> implements Form<Subject> {
  readonly #fields: FormFields
  readonly #prefix: string
  readonly #submission: Submission | undefined

  constructor(
    fields: FormFields,
    prefix: string,
    submission: Submission | undefined,
  ) {
    this.#fields = fields
    this.#prefix = prefix
    this.#submission = submission
  }

  label(name: FieldName<Subject>): { readonly htmlFor: string } {
    return { htmlFor: this.#id(name) }
  }

  input(name: FieldName<Subject>): Input {
    const schema = this.#schema(name)
    const type = inputType(name, schema)
    const control = this.#control(name, schema)

    if (type === 'file') {
      const accept = fileAccept(schema)

      return {
        ...control,
        type,
        required: control.required && !this.#fields.editing,
        ...(accept !== undefined && { accept }),
      }
    }

    if (type === 'checkbox') {
      return {
        ...control,
        required: false,
        type,
        ...(!this.#private(name) && { value: 'true' }),
        checked: isChecked(this.#value(name, schema)),
      }
    }

    const step =
      type === 'number' || type === 'datetime-local'
        ? inputStep(schema)
        : undefined

    const value = this.value(name)

    return {
      ...control,
      type,
      ...(step !== undefined && { step }),
      ...(value !== undefined && { value }),
    }
  }

  textarea(
    name: FieldName<Subject>,
  ): Control & { readonly children: string | undefined } {
    const text = this.value(name)

    // The HTML parser drops one newline immediately after the opening tag.
    const children =
      text !== undefined && /^[\r\n]/.test(text) ? `\n${text}` : text

    return { ...this.select(name), children }
  }

  select(name: FieldName<Subject>): Control {
    return this.#control(name, this.#schema(name))
  }

  option(
    name: FieldName<Subject>,
    value: string | number | boolean,
  ): { readonly value: string; readonly selected: boolean } {
    const current = this.#value(name, this.#schema(name))
    const choices = Array.isArray(current) ? current : [current]
    const text = String(value)

    return {
      value: text,
      selected: choices.some((choice) => fieldText(choice) === text),
    }
  }

  value(name: FieldName<Subject>): string | undefined {
    if (this.#private(name)) return undefined

    return fieldText(this.#value(name, this.#schema(name)))
  }

  errors(name?: ErrorName<Subject>): readonly string[] {
    const entries = Object.entries(this.#submission?.errors ?? {})

    if (name !== undefined) {
      return entries
        .filter(
          ([field]) =>
            field === name || (name !== 'base' && field.startsWith(`${name}.`)),
        )
        .flatMap(([, messages]) => messages)
    }

    return entries.flatMap(([field, messages]) =>
      field === 'base'
        ? messages
        : messages.map((message) => `${readableName(field)}: ${message}`),
    )
  }

  error(name: ErrorName<Subject>): {
    readonly id: string
    readonly children: string
    readonly hidden: boolean
  } {
    const errors = this.errors(name)

    const chooseAgain =
      errors.length === 0 && name !== 'base' && this.#fileWasSubmitted(name)

    return {
      id: this.#errorId(name),
      children: chooseAgain ? 'Choose the file again' : errors.join(' '),
      hidden: errors.length === 0 && !chooseAgain,
    }
  }

  #control(name: FieldName<Subject>, schema: core.$ZodType): Control {
    const hasErrors = this.errors(name).length > 0

    return {
      id: this.#id(name),
      name,
      required:
        schema._zod.optin === undefined &&
        emptyValue(schema) === '' &&
        !acceptsEmptyText(schema),
      ...(hasErrors && { 'aria-invalid': 'true' as const }),
      ...((hasErrors || this.#fileWasSubmitted(name)) && {
        'aria-describedby': this.#errorId(name),
      }),
    }
  }

  #fileWasSubmitted(name: FieldName<Subject>): boolean {
    if (!this.#submission?.has(name)) return false

    const sent = this.#submission.input.get(name)

    if (sent?.source !== 'text' || !holdsFile(this.#schema(name))) return false

    const files = Array.isArray(sent.value) ? sent.value : [sent.value]

    return files.some((file) => file instanceof File && !isBlankFile(file))
  }

  #schema(name: FieldName<Subject>): core.$ZodType {
    const { shape } = this.#fields.schema
    const type = Object.hasOwn(shape, name) ? shape[name] : undefined

    if (type === undefined)
      throw new Error(`The form has no field named ${name}.`)

    return type
  }

  #value(name: FieldName<Subject>, schema: core.$ZodType): unknown {
    if (this.#private(name)) return undefined

    const submission = this.#submission?.has(name)
      ? this.#submission
      : undefined

    const sent = submission?.input.get(name)

    if (sent !== undefined) {
      return sent.source === 'text' &&
        Array.isArray(sent.value) &&
        !acceptsList(schema)
        ? sent.value.at(-1)
        : sent.value
    }

    // A browser sends nothing for an unticked checkbox or an empty selection.
    if (submission && inputType(name, schema) === 'checkbox') return false
    if (submission && isList(schema)) return []

    const { values } = this.#fields

    return values === undefined
      ? initialValue(schema)
      : Reflect.get(values, name)
  }

  #private(name: FieldName<Subject>): boolean {
    return isPassword(name) || this.#fields.hidden.includes(name)
  }

  #id(name: ErrorName<Subject>): string {
    return `${this.#prefix}_${name}`
  }

  #errorId(name: ErrorName<Subject>): string {
    return `${this.#id(name)}_error`
  }
}
