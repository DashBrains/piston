import { expect, test } from 'vitest'
import * as z from 'zod'
import { ApplicationForm } from '../../core/src/forms/application-form.js'
import { FormBuilder } from '../../core/src/forms/form-builder.js'
import { readFields, subjectKey } from '../../core/src/forms/subject.js'
import { Submission } from '../../core/src/forms/submissions.js'

class Upload extends ApplicationForm.fields({
  title: z.string(),
  document: z.file().optional(),
  attachments: z.array(z.file()).optional(),
}) {}

const blank = new File([], '')
const chosen = new File(['content'], 'document.txt')

function failedForm(
  document: File,
  attachments: readonly File[],
  errors: Submission['errors'] = { title: ['Required'] },
): FormBuilder<Upload> {
  const key = subjectKey(Upload)
  const submission = new Submission(key)

  submission.addFields(['title', 'document', 'attachments'])

  submission.input = new Map([
    ['document', { value: document, source: 'text' }],
    ['attachments', { value: attachments, source: 'text' }],
  ])

  submission.add({ errors })

  return new FormBuilder(readFields(Upload, key), 'upload', submission)
}

test('a chosen file gets a reselection reminder without a field error', () => {
  const form = failedForm(chosen, [blank, new File([], 'chosen-empty.txt')])

  for (const name of ['document', 'attachments'] as const) {
    const id = `upload_${name}_error`

    expect(form.error(name)).toEqual({
      id,
      children: 'Choose the file again',
      hidden: false,
    })

    expect(form.input(name)['aria-describedby']).toBe(id)
    expect(form.input(name)).not.toHaveProperty('aria-invalid')
    expect(form.errors(name)).toEqual([])
  }

  expect(form.errors()).toEqual(['Title: Required'])
})

test('unselected files do not get a reminder, and file errors take precedence', () => {
  const empty = failedForm(blank, [blank, blank])

  for (const name of ['document', 'attachments'] as const) {
    expect(empty.error(name)).toMatchObject({ children: '', hidden: true })
    expect(empty.input(name)).not.toHaveProperty('aria-describedby')
  }

  const invalid = failedForm(chosen, [chosen], {
    document: ['Invalid document'],
    'attachments.0': ['Invalid attachment'],
  })

  expect(invalid.error('document').children).toBe('Invalid document')
  expect(invalid.error('attachments').children).toBe('Invalid attachment')
  expect(invalid.input('document')['aria-invalid']).toBe('true')
  expect(invalid.input('attachments')['aria-invalid']).toBe('true')
})
