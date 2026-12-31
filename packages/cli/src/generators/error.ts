import {
  type ClientErrorStatusCode,
  type ServerErrorStatusCode,
} from 'hono/utils/http-status'
import { findAppClasses } from '../autoload/app-classes.js'
import { generatorName, requireAvailable } from './names.js'
import { callLine } from './template-layout.js'
import { FilePlan, type WriteOptions } from './writer.js'

const errorStatuses: ReadonlySet<number> = new Set([
  400, 401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413, 414,
  415, 416, 417, 418, 421, 422, 423, 424, 425, 426, 428, 429, 431, 451, 500,
  501, 502, 503, 504, 505, 506, 507, 508, 510, 511,
] satisfies (ClientErrorStatusCode | ServerErrorStatusCode)[])

export async function generateErrorFiles(
  root: string,
  input: string,
  rawStatus: string | undefined,
  options: WriteOptions,
): Promise<void> {
  const name = generatorName(input, 'error')
  const status = rawStatus === undefined ? 422 : Number(rawStatus)

  if (
    (rawStatus !== undefined && !/^\d{3}$/.test(rawStatus)) ||
    !errorStatuses.has(status)
  ) {
    throw new Error(
      `--status ${JSON.stringify(rawStatus)}: Use an HTTP error status supported by Hono, such as 402 or 422.`,
    )
  }

  requireAvailable(name, findAppClasses(root))

  const declaration = `export class ${name.className} extends ApplicationError`
  const constructor = `new ${name.className}`
  const assign = `  const error = ${constructor}`
  const message = "'The request failed.'"

  const error = {
    path: name.path,
    content:
      status === 422
        ? `${declaration} {}\n`
        : `${declaration} {\n  static status = ${status}\n}\n`,
  }

  const test = [
    "import { expect, test } from 'vitest'",
    '',
    `test('${name.className} uses HTTP status ${status}', () => {`,
    ...(`${assign}(`.length <= 80
      ? callLine(assign, [message])
      : ['  const error =', ...callLine(`    ${constructor}`, [message])]),
    '',
    ...callLine('  expect(error.name).toBe', [`'${name.className}'`]),
    "  expect(error.message).toBe('The request failed.')",
    ...callLine('  expect', [`${name.className}.status`], `.toBe(${status})`),
    '})',
    '',
  ].join('\n')

  const plan = new FilePlan(root, options)

  await plan.collect([
    error,
    { path: `test/errors/${name.stem}_test.ts`, content: test },
  ])

  await plan.write()
}
