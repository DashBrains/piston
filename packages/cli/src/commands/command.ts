/** Runs in the application's root folder. A number is the exit code. */
export type Run = (root: string) => Promise<number | void>

/**
 * One command. Its file loads with every other command's, so it imports the code
 * that does the work inside `Run`, because Vite and Miniflare start slowly.
 */
export interface Command {
  /** The words after `piston`, such as `db migrate`. */
  readonly name: string
  /** Lines of the help text: how to write the command and what it does. */
  readonly usage: readonly (readonly [string, string])[]
  /** The package or packages that the application must depend on besides core. */
  readonly requires?: string | readonly string[]
  /** Answers `--help` itself. */
  readonly ownHelp?: boolean
  /** Reads what follows the name. Undefined answers with the help text. */
  read(args: string[]): Run | undefined
}
