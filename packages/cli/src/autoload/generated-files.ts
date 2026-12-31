import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { databasePackage, jobsPackage } from '../application-packages.js'
import { scheduleFile } from '../schedules/read.js'
import { cloudflareConfigFile } from '../worker-settings.js'
import { type AppClasses } from './app-classes.js'
import { typeDeclarationsFor } from './piston-names.js'
import { renderRuntimeTypes } from './runtime-types.js'

const folder = '.piston'
export const generatedNotice =
  '// Written by Piston. Do not edit or commit this file.'

/** The Worker's entry, relative to the application's root. */
export const workerEntry = `${folder}/worker.ts`

/** Loads every class. */
export const classesFile = `${folder}/classes.js`

/** Exports every class, but only once all of them have loaded. */
export const loadedClassesFile = `${folder}/loaded-classes.js`

/** Writes the files that Vite, the editor and `tsc` read. */
export function writeGeneratedFiles(
  root: string,
  classes: AppClasses,
  packages: ReadonlySet<string>,
  pistonNames: ReadonlyMap<string, string>,
): void {
  const jobs = packages.has(jobsPackage)

  const files = {
    [workerEntry]: renderWorker(
      jobs,
      jobs && existsSync(`${root}/${scheduleFile}`),
    ),
    [classesFile]: renderClasses(classes),
    [loadedClassesFile]: renderLoadedClasses(classes),
    // Not a .d.ts file, because skipLibCheck hides errors in those.
    [`${folder}/names.ts`]: renderNames(
      classes,
      packages,
      pistonNames,
      existsSync(`${root}/${cloudflareConfigFile}`),
    ),
    [`${folder}/runtime.d.ts`]: renderRuntimeTypes(new Set(classes.keys())),
    // The queue consumer passes the classes on without looking at their types.
    ...(packages.has(jobsPackage) && {
      [`${folder}/loaded-classes.d.ts`]: `${generatedNotice}\nexport {}\n`,
    }),
  }

  mkdirSync(`${root}/${folder}`, { recursive: true })

  for (const [file, content] of Object.entries(files)) {
    writeIfChanged(`${root}/${file}`, content)
  }
}

function renderWorker(jobs: boolean, scheduled: boolean): string {
  const handler = jobs
    ? [
        `import { createJobConsumer } from '@pistonjs/jobs/worker'`,
        `import * as classes from './loaded-classes.js'`,
        `import app from '../config/routes.js'`,
        ...(scheduled
          ? [
              `import { createScheduleHandler } from '@pistonjs/jobs/worker'`,
              `import schedule from '../config/schedule.js'`,
            ]
          : []),
        '',
        `export default { fetch: app.fetch, queue: createJobConsumer(classes)${scheduled ? ', scheduled: createScheduleHandler(schedule)' : ''} }`,
      ]
    : [`export { default } from '../config/routes.js'`]

  return [generatedNotice, `import './classes.js'`, ...handler, ''].join('\n')
}

export function renderClasses(classes: AppClasses): string {
  return [
    generatedNotice,
    `import { setClasses } from './loaded-classes.js'`,
    ...[...classes].map(
      ([name, file]) => `import { ${name} } from '${importPath(file)}'`,
    ),
    '',
    `setClasses({ ${[...classes.keys()].join(', ')} })`,
    '',
  ].join('\n')
}

/**
 * This file imports no class, so two classes that use each other do not import
 * each other in a circle. Vite can stop on such a circle when two reloads
 * overlap.
 */
export function renderLoadedClasses(classes: AppClasses): string {
  const names = [...classes.keys()]

  return [
    generatedNotice,
    ...names.map((name) => `export let ${name}`),
    '',
    'export function setClasses(classes) {',
    ...names.map((name) => `  ${name} = classes.${name}`),
    '}',
    '',
  ].join('\n')
}

/**
 * Lists the autoloaded names. An import alias carries a class, its type and its
 * type parameters, so nothing else about the class is generated. `GlobalProps`
 * gives `exports.default` its type in `cloudflare:workers`.
 */
function renderNames(
  classes: AppClasses,
  packages: ReadonlySet<string>,
  pistonNames: ReadonlyMap<string, string>,
  hasCloudflareConfig: boolean,
): string {
  const sources = new Map(pistonNames)
  for (const [name, file] of classes) sources.set(name, importPath(file))

  const databaseType = classes.has('D1Database')
    ? 'CloudflareD1Database'
    : 'D1Database'

  const queueType = classes.has('Queue') ? 'CloudflareQueue' : 'Queue'

  const bindings = [
    ...(packages.has(databasePackage) ? [`      DB: ${databaseType}`] : []),
    ...(packages.has(jobsPackage)
      ? [
          `      JOBS: ${queueType}<import('@pistonjs/jobs/worker').JobMessage>`,
          `      FAILED_JOBS: ${queueType}<import('@pistonjs/jobs/worker').FailedJobMessage>`,
        ]
      : []),
  ]

  const frameworkBindings = [
    ...(packages.has(databasePackage) ? ["'DB'"] : []),
    ...(packages.has(jobsPackage) ? ["'JOBS'", "'FAILED_JOBS'"] : []),
  ]

  const omit = frameworkBindings.join(' | ') || 'never'

  return [
    ...globalNames(
      sources,
      hasCloudflareConfig
        ? [
            `type WorkerConfig = typeof import('${importPath(cloudflareConfigFile)}').default`,
            `type AppBindings = import('@pistonjs/cli/config').ConfigEnv<WorkerConfig>`,
          ]
        : [],
    ),
    ...typeDeclarationsFor(packages),
    '  namespace Cloudflare {',
    ...(hasCloudflareConfig || bindings.length > 0
      ? [
          hasCloudflareConfig
            ? `    interface Env extends Omit<AppBindings, ${omit}> {`
            : '    interface Env {',
          ...bindings,
          '    }',
        ]
      : []),
    '    interface GlobalProps {',
    `      mainModule: typeof import('./worker.js')`,
    '    }',
    '  }',
    '}',
    '',
  ].join('\n')
}

export function globalNames(
  sources: ReadonlyMap<string, string>,
  localTypes: readonly string[] = [],
): string[] {
  const modules = [...new Set(sources.values())]

  return [
    generatedNotice,
    ...modules.map(
      (from, index) => `import * as module${index} from '${from}'`,
    ),
    '',
    ...localTypes,
    ...(localTypes.length > 0 ? [''] : []),
    'declare global {',
    ...[...sources].map(
      ([name, from]) =>
        `  export import ${name} = module${modules.indexOf(from)}.${name}`,
    ),
  ]
}

/** TypeScript and Vite resolve the output extension to the source file. */
function importPath(file: string): string {
  return `../${file.replace(/\.tsx?$/, '.js')}`
}

export function writeIfChanged(file: string, content: string): void {
  if (readIfPresent(file) !== content) writeFileSync(file, content)
}

function readIfPresent(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined

    throw error
  }
}
