import { type Input, InvalidInput, isFailedSave } from '../params/index.js'
import {
  type FormSubject,
  type SubjectKey,
  sameSubject,
  subjectKey,
} from './subject.js'

type Failure = Pick<InvalidInput, 'errors'>

/** What `permit()` or `parse()` read from the request for one subject. */
export class Submission {
  readonly key: SubjectKey
  input: Input = new Map()
  /** Whether a view asked for this form. */
  shown = false
  readonly #fields = new Set<string>()
  #failure: Failure | undefined

  constructor(key: SubjectKey) {
    this.key = key
  }

  get errors(): Failure['errors'] {
    return this.#failure?.errors ?? {}
  }

  /** Whether the visitor can fix what is wrong, which a field left out is not. */
  get canBeFixed(): boolean {
    return Object.keys(this.errors).some(
      (name) => name === 'base' || this.has(name.split('.')[0] ?? name),
    )
  }

  addFields(fields: readonly string[]): void {
    for (const field of fields) this.#fields.add(field)
  }

  /** Whether the action asked for this field. */
  has(field: string): boolean {
    return this.#fields.has(field)
  }

  add(failure: Failure): void {
    this.#failure = failure
  }

  holds(failure: Failure): boolean {
    return this.#failure === failure
  }
}

/** Belongs to one controller, and so to one request. */
export class Submissions {
  readonly #list: Submission[] = []

  /** An action may ask for the fields of one subject in several calls. */
  start(subject: FormSubject, fields: readonly string[]): Submission {
    let submission = this.forSubject(subject)

    if (submission === undefined) {
      submission = new Submission(subjectKey(subject))
      this.#list.push(submission)
    }

    submission.addFields(fields)

    return submission
  }

  forSubject(subject: FormSubject): Submission | undefined {
    const key = subjectKey(subject)

    return this.#list.find((submission) => sameSubject(submission.key, key))
  }

  /**
   * Gives an error that an action throws to the form it is about. A failed save
   * belongs to the form of its record, and other errors to the only form that
   * the action read.
   */
  addError(error: unknown): void {
    if (this.forError(error) !== undefined) return

    const only = this.#list.length === 1 ? this.#list[0] : undefined

    if (isFailedSave(error) && error['~record'] !== undefined) {
      // An ApplicationForm has no record, so what it saves reports to it.
      const form = only && '~schema' in only.key.type ? only : undefined
      const submission = this.forSubject(error['~record']) ?? form
      submission?.add(error)
    } else if (error instanceof InvalidInput || isFailedSave(error)) {
      only?.add(error)
    }
  }

  /** Gives an error to the form that an action names, whatever it is about. */
  attachError(subject: FormSubject, error: unknown): void {
    if (!(error instanceof InvalidInput) && !isFailedSave(error)) throw error

    this.start(subject, []).add(error)
  }

  forError(error: unknown): Submission | undefined {
    if (!(error instanceof InvalidInput) && !isFailedSave(error)) return

    return this.#list.find((submission) => submission.holds(error))
  }
}
