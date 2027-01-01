import { createRequire } from 'node:module'
import path from 'node:path'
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
    readonly preserveFormatting?: true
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
  readonly content: string
}
type Decision = Pending & { readonly verb: Verb }

interface Prettier {
  getFileInfo(
    file: string,
    options: { ignorePath: string; resolveConfig: false },
  ): Promise<{ ignored: boolean }>
  resolveConfig(
    file: string,
    options: { editorconfig: true },
  ): Promise<Record<string, unknown> | null>
  format(
    source: string,
    options: { filepath: string },
  ): string | Promise<string>
}

/** Holds approvals until every file, including any dependent edits, is ready. */
export class FilePlan {
  readonly #entries: Decision[] = []
  #overwriteAll = false
  #prettier: Prettier | null | undefined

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

      const current = await readTarget(this.root, file.path)
      const content = await this.#format(file)
      pending.push({ file, current, content })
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
                proposed: decision.content,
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
        this.#entries.flatMap(({ file, verb, current, content }) =>
          verb === 'identical' || verb === 'skip'
            ? []
            : [{ path: file.path, content, previous: current }],
        ),
      )
    }

    for (const entry of this.#entries) print(entry)
  }

  async #format({ path: file, content, edit }: GeneratedFile): Promise<string> {
    if (
      !/\.tsx?$/.test(file) ||
      content === edit?.previous ||
      edit?.preserveFormatting
    )
      return content

    const filepath = path.join(this.root, file)

    try {
      if (this.#prettier === undefined) this.#prettier = loadPrettier(this.root)

      const prettier = this.#prettier

      if (prettier === null) return content

      const { ignored } = await prettier.getFileInfo(filepath, {
        ignorePath: path.join(this.root, '.prettierignore'),
        resolveConfig: false,
      })

      if (ignored) return content

      const config = await prettier.resolveConfig(filepath, {
        editorconfig: true,
      })

      const options = { ...config, filepath }
      const previous = edit?.previous

      if (
        previous !== undefined &&
        (await prettier.format(previous, options)) !== previous
      ) {
        return content
      }

      return await prettier.format(content, options)
    } catch (cause) {
      throw new Error(`${file}: Prettier failed. ${String(cause)}`, { cause })
    }
  }

  #decide(entry: Pending): Decision {
    const { file, current, content } = entry

    if (file.edit !== undefined && current !== file.edit.previous) {
      throw new Error(
        `${file.path} changed during generation. Run the command again.`,
      )
    }

    if (current === content) return { ...entry, verb: 'identical' }
    if (current === undefined) return { ...entry, verb: 'create' }
    if (file.edit !== undefined) return { ...entry, verb: file.edit.verb }
    if (this.options.force || this.#overwriteAll)
      return { ...entry, verb: 'overwrite' }
    if (this.options.skip) return { ...entry, verb: 'skip' }

    return { ...entry, verb: 'conflict' }
  }
}

function loadPrettier(root: string): Prettier | null {
  const require = createRequire(path.join(root, 'package.json'))
  let entry: string

  try {
    entry = require.resolve('prettier')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'MODULE_NOT_FOUND')
      return null

    throw error
  }

  return require(entry) as Prettier
}

function print({ file, verb }: Decision): void {
  const label = verb.padStart(9)
  const status = process.stdout.isTTY ? styleText(styles[verb], label) : label
  const detail = file.detail === undefined ? '' : ` (${file.detail})`
  process.stdout.write(`${status}  ${file.path}${detail}\n`)
}
