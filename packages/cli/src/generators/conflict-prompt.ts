import { type createInterface } from 'node:readline/promises'

type Answer = 'overwrite' | 'skip' | 'all'

export async function askConflict(
  terminal: ReturnType<typeof createInterface>,
  {
    path: file,
    current,
    proposed,
  }: { path: string; current: string; proposed: string },
  signal: AbortSignal,
): Promise<Answer> {
  process.stdout.write(`${file} already exists and differs.\n`)

  while (!signal.aborted) {
    const response = await terminal
      .question('Overwrite? [y]es, [n]o, [a]ll, [q]uit, [d]iff: ', { signal })
      .catch((cause: unknown) => {
        throw new Error('Stopped. Piston wrote no files.', { cause })
      })

    switch (response.trim().toLowerCase()) {
      case 'yes':
      case 'y':
        return 'overwrite'
      case 'no':
      case 'n':
        return 'skip'
      case 'all':
      case 'a':
        return 'all'
      case 'diff':
      case 'd':
        process.stdout.write(lineDiff(file, current, proposed))
        break
      case 'quit':
      case 'q':
        throw new Error('Stopped. Piston wrote no files.')
    }
  }

  throw new Error('Stopped. Piston wrote no files.')
}

function lineDiff(file: string, current: string, proposed: string): string {
  const before = current.split('\n')
  const after = proposed.split('\n')
  let start = 0
  while (start < before.length && before[start] === after[start]) start++

  let end = 0
  while (
    end < Math.min(before.length, after.length) - start &&
    before.at(-end - 1) === after.at(-end - 1)
  )
    end++

  return [
    `--- ${file}`,
    `+++ generated ${file}`,
    ...before.slice(start, before.length - end).map((line) => `-${line}`),
    ...after.slice(start, after.length - end).map((line) => `+${line}`),
    '',
  ].join('\n')
}
