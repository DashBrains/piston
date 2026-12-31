import { findAppClasses, findFactories } from '../autoload/app-classes.js'
import { writeModelPlan } from './model.js'
import { requireGeneratedNames } from './names.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

export interface FailedJobOptions extends WriteOptions {
  readonly 'no-migration'?: boolean | undefined
}

const modelContent = [
  'export class FailedJob extends ApplicationModel.fields({',
  '  messageId: string().required().unique(),',
  '  job: string().required(),',
  '  args: text().required(),',
  '  object: text(),',
  '  errorName: string().required(),',
  '  errorMessage: text().required({ allowEmpty: true }),',
  '  errorStack: text(),',
  '  attempts: integer().required(),',
  '  failedAt: datetime().required(),',
  '}) {',
  '  /** Piston calls this for each failed job. Change what it stores here. */',
  '  static async record(failure: JobFailure): Promise<void> {',
  '    try {',
  '      await FailedJob.create({',
  '        messageId: failure.messageId,',
  '        job: failure.job,',
  '        args: JSON.stringify(failure.args),',
  '        object:',
  '          failure.object === undefined ? null : JSON.stringify(failure.object),',
  '        errorName: failure.error.name,',
  '        errorMessage: failure.error.message,',
  '        errorStack: failure.error.stack,',
  '        attempts: failure.attempts,',
  '        failedAt: failure.failedAt,',
  '      })',
  '    } catch (error) {',
  '      if (',
  '        error instanceof RecordInvalid &&',
  "        error.errors.messageId?.includes('Already taken') &&",
  '        Object.keys(error.errors).length === 1',
  '      ) {',
  '        return',
  '      }',
  '',
  '      throw error',
  '    }',
  '  }',
  '',
  '  /** Sends the job to the queue again and deletes this record. */',
  '  async retry(): Promise<void> {',
  '    await enqueueJob({',
  '      job: this.job,',
  '      args: JSON.parse(this.args),',
  '      object: this.object === null ? null : JSON.parse(this.object),',
  '    })',
  '',
  '    await this.destroy()',
  '  }',
  '}',
  '',
].join('\n')

const factoryContent = [
  'export const FailedJobFactory = factory(FailedJob, ({ index }) => ({',
  '  messageId: `message-${index}`,',
  "  job: 'SampleJob',",
  "  args: '{}',",
  '  object: null,',
  "  errorName: 'Error',",
  "  errorMessage: 'The job failed.',",
  '  errorStack: null,',
  '  attempts: 1,',
  "  failedAt: new Date('2026-01-01T00:00:00.000Z'),",
  '}))',
  '',
].join('\n')

const testContent = [
  "import { expect, test } from 'vitest'",
  '',
  'class SampleJob extends Job {',
  '  override perform(): void {}',
  '}',
  '',
  "test('FailedJob records each message once', async () => {",
  '  const failure: JobFailure = {',
  "    messageId: 'message-1',",
  "    job: 'SampleJob',",
  '    args: { id: 1 },',
  '    error: {',
  "      name: 'Error',",
  "      message: 'The job failed.',",
  "      stack: 'Error: The job failed.',",
  '    },',
  '    attempts: 6,',
  "    failedAt: new Date('2026-01-01T00:00:00.000Z'),",
  '  }',
  '',
  '  await FailedJob.record(failure)',
  '  await FailedJob.record(failure)',
  '',
  "  const records = await FailedJob.order('id')",
  '  expect(records).toHaveLength(1)',
  '',
  '  expect(records[0]).toMatchObject({',
  "    messageId: 'message-1',",
  "    job: 'SampleJob',",
  '    args: \'{"id":1}\',',
  "    errorName: 'Error',",
  "    errorMessage: 'The job failed.',",
  "    errorStack: 'Error: The job failed.',",
  '    attempts: 6,',
  '    failedAt: failure.failedAt,',
  '  })',
  '})',
  '',
  "test('FailedJob.retry enqueues the job and removes the record', async () => {",
  '  const record = await FailedJobFactory.create({',
  '    job: SampleJob.name,',
  "    args: '{}',",
  '  })',
  '',
  '  await record.retry()',
  '',
  '  assertEnqueued(SampleJob)',
  '  expect(await FailedJob.count()).toBe(0)',
  '})',
  '',
].join('\n')

export async function generateFailedJobFiles(
  root: string,
  options: FailedJobOptions,
): Promise<void> {
  const classes = findAppClasses(root)
  const factories = findFactories(root, classes)

  const files: readonly [GeneratedFile, GeneratedFile, GeneratedFile] = [
    { path: 'app/models/failed_job.ts', content: modelContent },
    { path: 'test/models/failed_job_test.ts', content: testContent },
    { path: 'test/factories/failed_job_factory.ts', content: factoryContent },
  ]

  requireGeneratedNames(
    files.map(({ path }) => path),
    new Map([...classes, ...factories]),
  )

  const plan = new FilePlan(root, options)
  await plan.collect(files)
  await writeModelPlan(plan, files[0], options)
}
