import {
  type Input,
  InvalidInput,
  type ModelConstructor,
  type ModelInput,
  isFailedSave,
} from '../params/index.js'
import { type FormConstructor } from './application-form.js'
import {
  type FormSubject,
  type SubjectKey,
  sameSubject,
  subjectKey,
} from './subject.js'

type Failure = Pick<InvalidInput, 'errors'>

/** What one `permit()` or `parse()` read from the request. */
export class Submission {
  readonly key: SubjectKey
  input: Input = new Map()
  /** Whether a view asked for this form. */
  shown = false
  readonly #fields: ReadonlySet<string>
  #failure: Failure | undefined

  constructor(
    subject: FormConstructor | ModelConstructor | ModelInput,
    fields: readonly string[],
  ) {
    this.key = subjectKey(subject)
    this.#fields = new Set(fields)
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

  start(
    subject: FormConstructor | ModelConstructor | ModelInput,
    fields: readonly string[],
  ): Submission {
    const submission = new Submission(subject, fields)
    this.#list.push(submission)

    return submission
  }

  forSubject(subject: FormSubject): Submission | undefined {
    const key = subjectKey(subject)

    return this.#list.findLast((submission) => sameSubject(submission.key, key))
  }

  /** Gives the error of a save to the submission of the same record. */
  addError(error: unknown): void {
    if (isFailedSave(error)) this.forSubject(error['~record'])?.add(error)
  }

  forError(error: unknown): Submission | undefined {
    if (!(error instanceof InvalidInput) && !isFailedSave(error)) return

    return this.#list.findLast((submission) => submission.holds(error))
  }
}
