export interface FailedJobRecord {
  readonly id: number
  readonly messageId: string
  readonly job: string
  readonly args: unknown
  readonly errorName: string
  readonly errorMessage: string
  readonly errorStack: string | null
  readonly attempts: number
  readonly failedAt: string
}

export interface FormatFailedJobsOptions {
  readonly json: boolean
}

/** Formats local failed job records as aligned one-line rows or JSON. */
export function formatFailedJobs(
  records: readonly FailedJobRecord[],
  { json }: FormatFailedJobsOptions,
): string {
  if (json) {
    return `${JSON.stringify(records, null, 2)}\n`
  }

  if (records.length === 0) return 'No failed jobs.\n'

  const rows = records.map((record) => ({
    id: String(record.id),
    job: record.job,
    attempts: `${record.attempts} ${record.attempts === 1 ? 'attempt' : 'attempts'}`,
    time: record.failedAt.replace(/\.\d{3}Z$/, 'Z'),
    error: oneLineError(record.errorName, record.errorMessage),
  }))

  const idWidth = Math.max(...rows.map(({ id }) => id.length))
  const jobWidth = Math.max(...rows.map(({ job }) => job.length))
  const attemptsWidth = Math.max(...rows.map(({ attempts }) => attempts.length))

  const lines = rows.map(
    ({ id, job, attempts, time, error }) =>
      `${id.padStart(idWidth)}  ${job.padEnd(jobWidth)}  ${attempts.padEnd(attemptsWidth)}  ${time}  ${error}`,
  )

  return `${lines.join('\n')}\n`
}

function oneLineError(name: string, message: string): string {
  const singleLine = message.replace(/\r?\n+/g, ' ').trim()

  return singleLine === '' ? name : `${name}: ${singleLine}`
}
