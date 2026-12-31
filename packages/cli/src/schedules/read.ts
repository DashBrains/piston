import { existsSync } from 'node:fs'
import path from 'node:path'
import { type UserConfig, loadEnv, mergeConfig, runnerImport } from 'vite'
import { applicationPackages, jobsPackage } from '../application-packages.js'
import { findAppClasses } from '../autoload/app-classes.js'
import { emptyJobs, scheduleFile, schedulePackage } from './empty-jobs.js'

export { scheduleFile } from './empty-jobs.js'

const entry = 'virtual:piston-schedule'
const mainEntry = /^@pistonjs\/jobs$/

export interface ScheduleConfig {
  readonly crons: readonly string[]
  readonly cronKey: (cron: string) => string
  /** The schedule file and the application files that it imports. */
  readonly files: readonly string[]
}

interface ScheduleModules {
  readonly default: unknown
  readonly cronKey: (cron: string) => string
}

type ViteOptions = Pick<
  UserConfig,
  'define' | 'envDir' | 'envPrefix' | 'resolve'
>

/** Runs the schedule file in Node.js, without the application's jobs. */
export async function readSchedule(
  root: string,
  mode: string,
  options: ViteOptions = {},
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
        mode,
        logLevel: 'silent',
        define: { ...envDefines(root, mode, options), ...options.define },
        // The main entry of the package needs a Worker.
        resolve: mergeConfig(options.resolve ?? {}, {
          alias: [{ find: mainEntry, replacement: schedulePackage }],
        }),
        plugins: [
          {
            name: 'piston:schedule-entry',
            resolveId: (id) => (id === entry ? id : undefined),
            load: (id) =>
              id === entry
                ? `export { default } from '/${scheduleFile}'; export { cronKey } from '${schedulePackage}'`
                : undefined,
          },
          emptyJobs(root, findAppClasses(root)),
        ],
      },
    )

    return {
      crons: cronsOf(module.default),
      cronKey: module.cronKey,
      files: dependencies,
    }
  } catch (cause) {
    throw new Error(explain(cause), { cause })
  }
}

/** The runner reads no `.env` files, but the build and the Worker do. */
function envDefines(
  root: string,
  mode: string,
  { envDir, envPrefix }: ViteOptions,
): Record<string, string> {
  if (envDir === false) return {}

  const values = loadEnv(mode, path.resolve(root, envDir ?? ''), envPrefix)

  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      `import.meta.env.${name}`,
      JSON.stringify(value),
    ]),
  )
}

function cronsOf(groups: unknown): string[] {
  if (
    !Array.isArray(groups) ||
    !groups.every(
      (group: { cron?: unknown } | null) => typeof group?.cron === 'string',
    )
  ) {
    throw new TypeError('Write export default schedule((every) => { ... }).')
  }

  return groups.map(({ cron }: { cron: string }) => cron)
}

function explain(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)

  if (message.includes("'cloudflare:")) {
    return `${scheduleFile}: The build runs this file in Node.js, so it cannot import a package or file that needs a Worker. Do that work in perform().`
  }

  return message.includes(scheduleFile)
    ? message
    : `${scheduleFile}: ${message}`
}
