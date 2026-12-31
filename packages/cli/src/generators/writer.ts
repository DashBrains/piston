import { createInterface } from 'node:readline/promises'
import { styleText } from 'node:util'
import { readTarget, requireUnchanged, writeFiles } from '../file-writes.js'
import { askConflict } from './conflict-prompt.js'

export interface GeneratedFile {
  readonly path: string
  readonly content: string
  readonly edit?: {
    readonly verb: 'update' | 'route'
    readonly previous: string | undefined
  }
  readonly detail?: string
}

export interface WriteOptions {
  readonly force?: boolean | undefined
  readonly skip?: boolean | undefined
  readonly 'dry-run'?: boolean | undefined
}

const styles = {
  create: 'green',
  update: 'cyan',
  route: 'cyan',
  identical: 'dim',
  skip: 'yellow',
  overwrite: 'yellow',
  conflict: 'red',
} as const

type Verb = keyof typeof styles
type Pending = {
  readonly file: GeneratedFile
  readonly current: string | undefined
}
type Decision = Pending & { readonly verb: Verb }

/** Holds approvals until every file, including any dependent edits, is ready. */
export class FilePlan {
  readonly #entries: Decision[] = []
  #overwriteAll = false

  constructor(
    readonly root: string,
    readonly options: WriteOptions,
  ) {}

  async collect(files: readonly GeneratedFile[]): Promise<void> {
    const pending: Pending[] = []

    for (const file of files) {
      if (
        this.#entries.some((entry) => entry.file.path === file.path) ||
        pending.some((entry) => entry.file.path === file.path)
      ) {
        throw new Error(`${file.path}: The generator planned this file twice.`)
      }

      pending.push({ file, current: await readTarget(this.root, file.path) })
    }

    const decisions = pending.map((entry) => this.#decide(entry))
    const conflicts = decisions.filter(({ verb }) => verb === 'conflict')

    if (conflicts.length === 0) {
      this.#entries.push(...decisions)

      return
    }

    const tty = process.stdin.isTTY && process.stdout.isTTY

    if (this.options['dry-run'] || !tty) {
      if (this.options['dry-run']) {
        for (const entry of decisions) print(entry)
      }

      const paths = conflicts.map(({ file }) => file.path).join(', ')
      throw new Error(
        `These files already exist with different contents: ${paths}. Use --force to replace them or --skip to keep them.`,
      )
    }

    const terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
    })

    const closed = new AbortController()
    terminal.on('close', () => closed.abort())
    terminal.on('SIGINT', () => closed.abort())

    try {
      for (const decision of decisions) {
        if (decision.verb !== 'conflict') {
          this.#entries.push(decision)
          continue
        }

        const verb = this.#overwriteAll
          ? 'overwrite'
          : await askConflict(
              terminal,
              {
                path: decision.file.path,
                current: decision.current ?? '',
                proposed: decision.file.content,
              },
              closed.signal,
            )

        if (verb === 'all') this.#overwriteAll = true

        this.#entries.push({
          ...decision,
          verb: verb === 'all' ? 'overwrite' : verb,
        })
      }
    } finally {
      terminal.close()
    }
  }

  keeps(file: GeneratedFile): boolean {
    return this.#entries.some(
      (entry) => entry.file === file && entry.verb === 'skip',
    )
  }

  async write(): Promise<void> {
    for (const { file, current } of this.#entries) {
      await requireUnchanged(this.root, file.path, current)
    }

    if (!this.options['dry-run']) {
      await writeFiles(
        this.root,
        this.#entries.flatMap(({ file, verb, current }) =>
          verb === 'identical' || verb === 'skip'
            ? []
            : [{ path: file.path, content: file.content, previous: current }],
        ),
      )
    }

    for (const entry of this.#entries) print(entry)
  }

  #decide(entry: Pending): Decision {
    const { file, current } = entry

    if (file.edit !== undefined && current !== file.edit.previous) {
      throw new Error(
        `${file.path} changed during generation. Run the command again.`,
      )
    }

    if (current === file.content) return { ...entry, verb: 'identical' }
    if (current === undefined) return { ...entry, verb: 'create' }
    if (file.edit !== undefined) return { ...entry, verb: file.edit.verb }
    if (this.options.force || this.#overwriteAll)
      return { ...entry, verb: 'overwrite' }
    if (this.options.skip) return { ...entry, verb: 'skip' }

    return { ...entry, verb: 'conflict' }
  }
}

function print({ file, verb }: Decision): void {
  const label = verb.padStart(9)
  const status = process.stdout.isTTY ? styleText(styles[verb], label) : label
  const detail = file.detail === undefined ? '' : ` (${file.detail})`
  process.stdout.write(`${status}  ${file.path}${detail}\n`)
}
