import { existsSync } from 'node:fs'
import path from 'node:path'
import {
  type Plugin,
  type UserConfig,
  mergeConfig,
  parseSync,
  runnerImport,
} from 'vite'
import { applicationPackages, jobsPackage } from '../application-packages.js'
import { type AppClasses, findAppClasses } from '../autoload/app-classes.js'
import { findUsedNames } from '../autoload/used-names.js'

export const scheduleFile = 'config/schedule.ts'
const schedulePackage = '@pistonjs/jobs/schedule'
const mainEntry = /^@pistonjs\/jobs$/
const entry = 'virtual:piston-schedule'
const jobPrefix = '\0piston-job:'

export interface ScheduleConfig {
  readonly crons: readonly string[]
  readonly cronKey: (cron: string) => string
  /** The schedule file and the application files that it imports. */
  readonly files: readonly string[]
}

interface ReadOptions {
  readonly mode: string
  readonly resolve?: UserConfig['resolve'] | undefined
}

interface ScheduleModules {
  readonly default: unknown
  readonly cronKey: (cron: string) => string
}

/**
 * Runs the schedule file in Node.js. Each class from `app/` is an empty class
 * with the same name there, so no application code loads.
 */
export async function readSchedule(
  root: string,
  { mode, resolve }: ReadOptions,
): Promise<ScheduleConfig | undefined> {
  if (!existsSync(path.join(root, scheduleFile))) return undefined

  if (!applicationPackages(root).has(jobsPackage)) {
    throw new Error(
      `${scheduleFile} requires ${jobsPackage} in package.json dependencies.`,
    )
  }

  try {
    const { module, dependencies } = await runnerImport<ScheduleModules>(
      entry,
      {
        root,
        logLevel: 'silent',
        mode,
        // The main entry of the package needs a Worker.
        resolve: mergeConfig(resolve ?? {}, {
          alias: [{ find: mainEntry, replacement: schedulePackage }],
        }),
        plugins: [emptyJobs(root, findAppClasses(root))],
      },
    )

    const groups = module.default

    if (!Array.isArray(groups)) {
      throw new TypeError('Write export default schedule((every) => { ... }).')
    }

    return {
      crons: groups.map(({ cron }: { cron: string }) => cron),
      cronKey: module.cronKey,
      files: dependencies,
    }
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`${scheduleFile}: ${message}`, { cause })
  }
}

function emptyJobs(root: string, classes: AppClasses): Plugin {
  const names = new Map(
    [...classes].map(([name, file]) => [`${root}/${file}`, name]),
  )

  return {
    name: 'piston:empty-jobs',
    enforce: 'pre',
    async resolveId(id, importer) {
      if (id === entry) return id

      const resolved = await this.resolve(id, importer, { skipSelf: true })
      const name = resolved === null ? undefined : names.get(resolved.id)

      return name === undefined ? resolved : jobPrefix + name
    },
    load(id) {
      if (id === entry) {
        return [
          `export { default } from ${JSON.stringify(`/${scheduleFile}`)}`,
          `export { cronKey } from ${JSON.stringify(schedulePackage)}`,
        ].join('\n')
      }

      if (id.startsWith(jobPrefix)) {
        return `export class ${id.slice(jobPrefix.length)} {}`
      }
    },
    transform(code, id) {
      if (id !== `${root}/${scheduleFile}`) return

      const { program } = parseSync(scheduleFile, code)

      const { whileLoading, insideFunctions } = findUsedNames(program, [
        'schedule',
        ...classes.keys(),
      ])

      const imports = [...new Set([...whileLoading, ...insideFunctions])].map(
        (name) => {
          const from =
            name === 'schedule' ? schedulePackage : `/${classes.get(name)}`

          return `import { ${name} } from ${JSON.stringify(from)};`
        },
      )

      return imports.join(' ') + code
    },
  }
}
