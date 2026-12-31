import { parseArgs } from 'node:util'
import {
  applicationPackages,
  databasePackage,
} from '../application-packages.js'

type Command = (root: string) => Promise<void>

const usage = `Usage:
  piston generate migration [name]          Write a migration for what changed in the models
  piston generate migration <name> --empty  Write a blank migration to fill in
  piston db migrate                         Apply pending migrations to the local database
`

/** Runs one command and returns the exit code. */
export async function run(args: readonly string[]): Promise<number> {
  if (args.length === 0 || args.includes('--help')) {
    process.stdout.write(usage)

    return 0
  }

  const command = readCommand(args)

  if (command === undefined) {
    process.stderr.write(usage)

    return 2
  }

  try {
    const root = process.cwd()
    requireDatabase(root)
    await command(root)

    return 0
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message.replace(/\s*\r?\n\s*/g, ' ')}\n`)

    return 1
  }
}

/** Each command loads its own code, because Vite and Miniflare start slowly. */
function readCommand(args: readonly string[]): Command | undefined {
  const [group, action, ...rest] = args

  if (group === 'generate' && action === 'migration') {
    const options = readMigrationOptions(rest)

    if (options === undefined) return undefined

    return async (root) => {
      const { generateMigration } = await import('./generate.js')
      await generateMigration(root, options)
    }
  }

  if (group === 'db' && action === 'migrate' && rest.length === 0) {
    return async (root) => {
      const { migrate } = await import('./migrate.js')
      await migrate(root)
    }
  }

  return undefined
}

function readMigrationOptions(
  args: string[],
): { name: string | undefined; empty: boolean } | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: { empty: { type: 'boolean', default: false } },
      allowPositionals: true,
    })

    if (positionals.length > 1) return undefined

    return { name: positionals[0], empty: values.empty }
  } catch {
    // parseArgs throws on an unknown option, which the usage text answers.
    return undefined
  }
}

function requireDatabase(root: string): void {
  if (applicationPackages(root).has(databasePackage)) return

  throw new Error(
    'Run this command from the application root, where package.json lists @pistonjs/database in dependencies.',
  )
}
