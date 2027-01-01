/** One row with the property names of the model. */
export type FailedJobRecord = Readonly<Record<string, unknown>>

export interface FormatFailedJobsOptions {
  readonly json: boolean
}

const maxErrorLength = 200

/** Formats local failed job records as aligned one-line rows or JSON. */
export function formatFailedJobs(
  records: readonly FailedJobRecord[],
  { json }: FormatFailedJobsOptions,
): string {
  if (json) return `${JSON.stringify(records, null, 2)}\n`
  if (records.length === 0) return 'No failed jobs.\n'

  const rows = records.map(
    ({ id, job, attempts, failedAt, errorName, errorMessage }) => [
      cell(id),
      cell(job),
      attempts === undefined
        ? ''
        : `${cell(attempts)} ${attempts === 1 ? 'attempt' : 'attempts'}`,
      cell(failedAt).replace(/\.\d{3}Z$/, 'Z'),
      [cell(errorName), cell(errorMessage)]
        .filter((text) => text !== '')
        .join(': ')
        .slice(0, maxErrorLength),
    ],
  )

  const widths = [0, 1, 2, 3].map((column) =>
    rows.reduce((width, row) => Math.max(width, row[column]?.length ?? 0), 0),
  )

  const lines = rows.map((row) =>
    row
      .map((text, column) =>
        column === 0
          ? text.padStart(widths[0] ?? 0)
          : text.padEnd(widths[column] ?? 0),
      )
      .join('  ')
      .trimEnd(),
  )

  return `${lines.join('\n')}\n`
}

export function jobsNotFound(ids: readonly number[]): Error {
  const list = ids.join(', ')

  return new Error(
    ids.length === 1
      ? `Failed job ${list} was not found.`
      : `Failed jobs ${list} were not found.`,
  )
}

/** Errors can hold line breaks and codes that change the terminal. */
function cell(value: unknown): string {
  return value === null || value === undefined
    ? ''
    : String(value)
        .replace(/\p{Cc}+/gu, ' ')
        .trim()
}
