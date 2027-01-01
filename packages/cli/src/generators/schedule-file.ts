import MagicString from 'magic-string'
import { walk } from 'oxc-walker'
import { type ESTree, parseSync } from 'vite'
import { readTarget } from '../file-writes.js'
import { scheduleFile } from '../schedules/empty-jobs.js'
import { indentAt } from './routes-file.js'
import { type GeneratedFile } from './writer.js'

type ScheduleEdit =
  | { readonly file: GeneratedFile; readonly warning?: never }
  | { readonly file?: never; readonly warning: string }

/** Adds a daily job to the schedule, or says which line to add by hand. */
export async function planDailyJob(
  root: string,
  jobName: string,
): Promise<ScheduleEdit> {
  return addDailyJob(await readTarget(root, scheduleFile), jobName)
}

function addDailyJob(
  source: string | undefined,
  jobName: string,
): ScheduleEdit {
  const lineFor = (every: string): string =>
    `${every}.day({ at: '03:00' }).run(${jobName})`

  if (source === undefined) {
    return {
      file: {
        path: scheduleFile,
        content: [
          'export default schedule((every) => {',
          `  ${lineFor('every')}`,
          '})',
          '',
        ].join('\n'),
      },
    }
  }

  const warning = `Add ${lineFor('every')} to ${scheduleFile}.`
  const { program, errors, comments } = parseSync(scheduleFile, source)

  if (errors.length > 0) return { warning }

  const exported = program.body.find(
    (node) => node.type === 'ExportDefaultDeclaration',
  )

  const call = exported?.declaration

  if (
    call?.type !== 'CallExpression' ||
    call.callee.type !== 'Identifier' ||
    call.callee.name !== 'schedule'
  ) {
    return { warning }
  }

  const [draw] = call.arguments

  if (
    draw?.type !== 'ArrowFunctionExpression' &&
    draw?.type !== 'FunctionExpression'
  ) {
    return { warning }
  }

  const [every] = draw.params

  if (every?.type !== 'Identifier' || every.name === 'this') return { warning }

  const { body } = draw

  if (body === null) return { warning }

  const expressions =
    body.type === 'BlockStatement'
      ? body.body.flatMap((statement) =>
          statement.type === 'ExpressionStatement'
            ? [statement.expression]
            : [],
        )
      : [body]

  if (
    expressions.some((expression) =>
      isScheduledJob(expression, every.name, jobName),
    )
  ) {
    return {
      file: {
        path: scheduleFile,
        content: source,
        edit: { verb: 'update', previous: source },
      },
    }
  }

  const line = lineFor(every.name)

  if (
    mentionsJob(program, jobName) ||
    comments.some((comment) => comment.value.split(/\W+/).includes(jobName))
  )
    return { warning: `Add ${line} to ${scheduleFile}.` }

  const result = new MagicString(source)
  const newline = source.includes('\r\n') ? '\r\n' : '\n'
  const outer = indentAt(source, draw.start)

  if (body.type === 'BlockStatement') {
    if (body.body.some((statement) => statement.type === 'ReturnStatement')) {
      return { warning: `Add ${line} to ${scheduleFile}.` }
    }

    const offset = body.end - 1
    const lineStart = source.lastIndexOf('\n', offset - 1) + 1
    const leading = source.slice(lineStart, offset)

    const indent =
      body.body
        .map((statement) => indentAt(source, statement.start))
        .find((spaces) => spaces.length > outer.length) ?? `${outer}  `

    if (/^\s*$/.test(leading) && lineStart > body.start) {
      result.appendLeft(lineStart, `${indent}${line}${newline}`)
    } else {
      result.appendLeft(offset, ['', `${indent}${line}`, outer].join(newline))
    }
  } else {
    const indent = `${outer}  `
    const previousIndent = indentAt(source, body.start)

    const expression = source
      .slice(body.start, body.end)
      .split(/\r?\n/)
      .map((entry, index) => {
        if (index === 0) return indent + entry

        return entry.startsWith(previousIndent)
          ? indent + entry.slice(previousIndent.length)
          : entry
      })

    const head = draw.returnType?.end ?? draw.params.at(-1)?.end ?? draw.start
    const arrow = /^[\s,)]*=>/.exec(source.slice(head, body.start))
    const arrowEnd = arrow === null ? body.start : head + arrow[0].length

    const start = /^\s*$/.test(source.slice(arrowEnd, body.start))
      ? arrowEnd
      : body.start

    const tail = source.slice(body.end, call.end)
    const end = /^\s*,?\s*\)$/.test(tail) ? call.end - 1 : body.end

    result.overwrite(
      start,
      end,
      [
        arrow !== null && start === arrowEnd ? ' {' : '{',
        ...expression,
        `${indent}${line}`,
        `${outer}}`,
      ].join(newline),
    )
  }

  return {
    file: {
      path: scheduleFile,
      content: result.toString(),
      edit: { verb: 'update', previous: source },
      detail: line,
    },
  }
}

function isScheduledJob(
  expression: ESTree.Expression,
  every: string,
  name: string,
): boolean {
  if (expression.type !== 'CallExpression' || expression.optional) return false

  const { callee } = expression
  const job = expression.arguments[0]

  if (
    callee.type !== 'MemberExpression' ||
    callee.computed ||
    callee.optional ||
    callee.property.type !== 'Identifier' ||
    callee.property.name !== 'run' ||
    job?.type !== 'Identifier' ||
    job.name !== name ||
    callee.object.type !== 'CallExpression'
  ) {
    return false
  }

  let receiver: ESTree.Expression = callee.object

  while (receiver.type === 'CallExpression') {
    const member: ESTree.CallExpression['callee'] = receiver.callee

    if (
      receiver.optional ||
      member.type !== 'MemberExpression' ||
      member.optional
    )
      return false

    receiver = member.object
  }

  return receiver.type === 'Identifier' && receiver.name === every
}

function mentionsJob(program: ESTree.Program, name: string): boolean {
  let found = false

  walk(program, {
    enter(node) {
      if (found) this.skip()
      if (node.type === 'Identifier' && node.name === name) found = true
      if (node.type === 'Literal' && node.value === name) found = true
    },
  })

  return found
}
