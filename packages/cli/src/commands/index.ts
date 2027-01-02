import { corePackage, requireApplication } from '../application-packages.js'
import { type Command } from './command.js'
import { dbMigrate } from './db-migrate.js'
import { dbReset } from './db-reset.js'
import { dbSeed } from './db-seed.js'
import { deploy } from './deploy.js'
import { dev } from './dev.js'
import { generateAuth } from './generate-auth.js'
import { generateCache } from './generate-cache.js'
import { generateChannel } from './generate-channel.js'
import { generateController } from './generate-controller.js'
import { generateError } from './generate-error.js'
import { generateFailedJobs } from './generate-failed-jobs.js'
import { generateFileCleanup } from './generate-file-cleanup.js'
import { generateForm } from './generate-form.js'
import { generateJob } from './generate-job.js'
import { generateMigration } from './generate-migration.js'
import { generateModel } from './generate-model.js'
import { generateObject } from './generate-object.js'
import { generatePolicy } from './generate-policy.js'
import { generateResource } from './generate-resource.js'
import { generateScaffold } from './generate-scaffold.js'
import { jobsFailed } from './jobs-failed.js'
import { jobsRetry } from './jobs-retry.js'
import { objectsMigrate } from './objects-migrate.js'
import { routes } from './routes.js'
import { test } from './test.js'
import { types } from './types.js'

const commands: readonly Command[] = [
  dev,
  deploy,
  test,
  routes,
  types,
  generateAuth,
  generateModel,
  generateController,
  generateResource,
  generateScaffold,
  generateForm,
  generatePolicy,
  generateError,
  generateJob,
  generateFailedJobs,
  generateCache,
  generateFileCleanup,
  generateObject,
  generateChannel,
  generateMigration,
  dbMigrate,
  dbSeed,
  dbReset,
  jobsFailed,
  jobsRetry,
  objectsMigrate,
]

/** Runs one command and returns the exit code. */
export async function run(args: readonly string[]): Promise<number> {
  const command = commands.find(({ name }) => startsWith(args, name))

  const wantsHelp =
    args.length === 0 || (args.includes('--help') && !command?.ownHelp)

  if (wantsHelp) {
    process.stdout.write(helpText())

    return 0
  }

  const runCommand = command?.read(args.slice(wordsOf(command.name).length))

  if (command === undefined || runCommand === undefined) {
    process.stderr.write(helpText())

    return 2
  }

  try {
    const root = process.cwd()
    const required = command.requires ?? corePackage

    if (typeof required === 'string') {
      requireApplication(root, required)
    } else {
      for (const name of required) requireApplication(root, name)
    }

    return (await runCommand(root)) ?? 0
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message.trimEnd()}\n`)

    return 1
  }
}

function startsWith(args: readonly string[], name: string): boolean {
  return wordsOf(name).every(
    (word, index) =>
      args[index] === word ||
      (index === 0 && word === 'generate' && args[index] === 'g'),
  )
}

function wordsOf(name: string): string[] {
  return name.split(' ')
}

function helpText(): string {
  const lines = commands.flatMap(({ name, usage }) =>
    usage.map(
      ([form, description]) =>
        [`piston ${name} ${form}`.trimEnd(), description] as const,
    ),
  )

  const width = Math.max(...lines.map(([form]) => form.length))

  const rows = lines.map(
    ([form, description]) => `  ${form.padEnd(width)}  ${description}\n`,
  )

  return `Usage:\n${rows.join('')}`
}
