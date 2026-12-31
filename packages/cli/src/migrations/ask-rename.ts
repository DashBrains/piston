import { createInterface } from 'node:readline/promises'
import { type RenameQuestion } from './renames.js'

/** Asks in the terminal whether a removed table or column has a new name. */
export async function askRename({
  subject,
  object,
  kind,
  removed,
  added,
}: RenameQuestion): Promise<string | undefined> {
  const place = object === undefined ? '' : ` in ${object}`

  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      `${subject}: Run piston generate migration in a terminal to confirm whether a name changed${place}.`,
    )
  }

  const name = kind === 'table' ? removed : `${subject}.${removed}`
  const lost = kind === 'table' ? 'rows' : 'values'

  const choices = [
    ...added.map((to) => `It is now ${to}. Keep its ${lost}.`),
    `It was removed. Delete its ${lost}.`,
  ]

  process.stdout.write(
    [
      `The models${place} no longer have the ${kind} ${name}. What happened to it?`,
      ...choices.map((choice, index) => `  ${index + 1}. ${choice}`),
      '',
    ].join('\n'),
  )

  const terminal = createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  try {
    let answer = 0

    while (!(answer >= 1 && answer <= choices.length)) {
      const text = await terminal.question(
        `Type a number from 1 to ${choices.length}: `,
      )

      answer = /^\s*\d+\s*$/.test(text) ? Number(text) : 0
    }

    return added[answer - 1]
  } catch (cause) {
    // The promise rejects when the developer presses Ctrl-C or Ctrl-D.
    throw new Error('\nStopped. Piston wrote no migration.', { cause })
  } finally {
    terminal.close()
  }
}
