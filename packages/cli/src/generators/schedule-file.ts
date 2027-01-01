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
  const { program, errors } = parseSync(scheduleFile, source)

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

  if (hasScheduledJob(body, jobName)) {
    return {
      file: {
        path: scheduleFile,
        content: source,
        edit: { verb: 'update', previous: source },
      },
    }
  }

  const line = lineFor(every.name)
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

function hasScheduledJob(body: ESTree.Node, name: string): boolean {
  let found = false

  walk(body, {
    enter(node) {
      if (
        found ||
        node.type === 'ArrowFunctionExpression' ||
        node.type === 'FunctionExpression' ||
        node.type === 'FunctionDeclaration'
      ) {
        this.skip()

        return
      }

      if (
        node.type === 'CallExpression' &&
        node.callee.type === 'MemberExpression' &&
        !node.callee.computed &&
        node.callee.property.type === 'Identifier' &&
        node.callee.property.name === 'run' &&
        node.arguments[0]?.type === 'Identifier' &&
        node.arguments[0].name === name
      ) {
        found = true
      }
    },
  })

  return found
}
