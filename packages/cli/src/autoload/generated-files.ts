import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import {
  databasePackage,
  jobsPackage,
  objectsPackage,
  storagePackage,
} from '../application-packages.js'
import {
  objectTarget,
  requireKnownObjectFolders,
} from '../migrations/directory.js'
import { type Migration, readObjectMigrations } from '../migrations/read.js'
import { scheduleFile } from '../schedules/read.js'
import { cloudflareConfigFile } from '../worker-settings.js'
import { type AppClasses } from './app-classes.js'
import { generatedNotice, importPath, renderNames } from './names-file.js'
import { findObjectClasses } from './objects.js'
import { renderRuntimeTypes } from './runtime-types.js'

export { generatedNotice }

const folder = '.piston'

/** The Worker's entry, relative to the application's root. */
export const workerEntry = `${folder}/worker.ts`

/** Exports the Durable Objects for every Worker that runs the application. */
export const objectsFile = `${folder}/objects.ts`

/** Loads every class. */
export const classesFile = `${folder}/classes.js`

/** Exports every class, but only once all of them have loaded. */
export const loadedClassesFile = `${folder}/loaded-classes.js`

/** Writes the files that Vite, the editor and `tsc` read. */
export async function writeGeneratedFiles(
  root: string,
  classes: AppClasses,
  packages: ReadonlySet<string>,
  pistonNames: ReadonlyMap<string, string>,
): Promise<void> {
  const database = packages.has(databasePackage)
  const jobs = packages.has(jobsPackage)
  const objects = packages.has(objectsPackage)
  const objectClasses = findObjectClasses(root, classes, packages)

  const objectMigrations =
    objects && database
      ? await migrationsOf(root, objectClasses)
      : new Map<string, readonly Migration[]>()

  const files = {
    [workerEntry]: renderWorker({
      jobs,
      scheduled: jobs && existsSync(`${root}/${scheduleFile}`),
      objects,
    }),
    // An old file would import a class that is gone.
    ...((objects || existsSync(`${root}/${objectsFile}`)) && {
      [objectsFile]: renderObjects(
        objectClasses,
        {
          database,
          jobs,
          storage: packages.has(storagePackage),
        },
        objectMigrations,
      ),
    }),
    [classesFile]: renderClasses(
      classes,
      database && packages.has(storagePackage),
    ),
    [loadedClassesFile]: renderLoadedClasses(classes),
    // Not a .d.ts file, because skipLibCheck hides errors in those.
    [`${folder}/names.ts`]: renderNames(
      classes,
      packages,
      pistonNames,
      existsSync(`${root}/${cloudflareConfigFile}`),
    ),
    [`${folder}/runtime.d.ts`]: renderRuntimeTypes(
      new Set([...classes.keys(), ...pistonNames.keys()]),
    ),
    // The Worker's entry passes the classes on without looking at their types.
    ...((jobs || objects) && {
      [`${folder}/loaded-classes.d.ts`]: `${generatedNotice}\nexport {}\n`,
    }),
  }

  mkdirSync(`${root}/${folder}`, { recursive: true })

  for (const [file, content] of Object.entries(files)) {
    writeIfChanged(`${root}/${file}`, content)
  }
}

/** Updates `.piston/objects.ts` when an object migration file changes. */
export async function writeObjectsFile(
  root: string,
  objects: AppClasses,
  parts: ObjectParts,
): Promise<void> {
  const migrations = parts.database
    ? await migrationsOf(root, objects)
    : new Map<string, readonly Migration[]>()

  mkdirSync(`${root}/${folder}`, { recursive: true })

  writeIfChanged(
    `${root}/${objectsFile}`,
    renderObjects(objects, parts, migrations),
  )
}

async function migrationsOf(
  root: string,
  objects: AppClasses,
): Promise<Map<string, readonly Migration[]>> {
  requireKnownObjectFolders(root, objects.values())

  const entries = await Promise.all(
    [...objects].map(
      async ([name, file]) =>
        [
          name,
          await readObjectMigrations(root, objectTarget(name, file).directory),
        ] as const,
    ),
  )

  return new Map(entries)
}

interface WorkerParts {
  readonly jobs: boolean
  readonly scheduled: boolean
  readonly objects: boolean
}

function renderWorker({ jobs, scheduled, objects }: WorkerParts): string {
  return [
    generatedNotice,
    `import './classes.js'`,
    ...(jobs ? [`import * as classes from './loaded-classes.js'`] : []),
    ...(objects ? [`export * from './objects.js'`] : []),
    ...(jobs
      ? renderJobs(scheduled)
      : [`export { default } from '../config/routes.js'`]),
    '',
  ].join('\n')
}

function renderJobs(scheduled: boolean): string[] {
  return [
    `import { createJobConsumer } from '@pistonjs/jobs/worker'`,
    `import app from '../config/routes.js'`,
    ...(scheduled
      ? [
          `import { createScheduleHandler } from '@pistonjs/jobs/worker'`,
          `import schedule from '../config/schedule.js'`,
        ]
      : []),
    '',
    `const failedQueue = (import.meta as ImportMeta & { readonly PISTON_FAILED_QUEUE?: string }).PISTON_FAILED_QUEUE`,
    `export default { fetch: app.fetch, queue: createJobConsumer(classes, failedQueue)${scheduled ? ', scheduled: createScheduleHandler(schedule)' : ''} }`,
  ]
}

interface ObjectParts {
  readonly database: boolean
  readonly jobs: boolean
  readonly storage: boolean
}

function renderObjects(
  objects: AppClasses,
  { database, jobs, storage }: ObjectParts,
  migrations: ReadonlyMap<string, readonly Migration[]>,
): string {
  if (objects.size === 0) return `${generatedNotice}\nexport {}\n`

  const entries = [...objects]
  // Only records have files, and the registry is what destroys an object.
  const files = database && storage
  const locals = entries.map((_, index) => `object${index}`).join(', ')

  return [
    generatedNotice,
    `import './classes.js'`,
    `import * as classes from './loaded-classes.js'`,
    `import { exportDurableObject, ${jobs ? 'jobObjects, ' : ''}registerObjectErrors } from '@pistonjs/objects/worker'`,
    `import * as core from '@pistonjs/core'`,
    `import { answerInside, channelErrors } from '@pistonjs/core/routing'`,
    ...(jobs
      ? [
          `import { connectJobObjects, runObjectJob } from '@pistonjs/jobs/worker'`,
        ]
      : []),
    ...(database
      ? [
          `import * as database from '@pistonjs/database'`,
          `import { objectTables } from '@pistonjs/database/objects'`,
          `import { ${files ? 'connectObjectFiles, ' : ''}registerObjects } from '@pistonjs/objects/registry'`,
        ]
      : []),
    ...(files
      ? [`import { removeObjectFiles } from '@pistonjs/storage/worker'`]
      : []),
    ...entries.map(
      ([name, file], index) =>
        `import { ${name} as object${index} } from '${importPath(file)}'`,
    ),
    '',
    `registerObjectErrors(core, ${database ? 'database, ' : ''}classes)`,
    ...(database ? [`registerObjects(${locals})`] : []),
    ...(files ? ['connectObjectFiles(removeObjectFiles)'] : []),
    ...(jobs ? [`connectJobObjects(jobObjects(${locals}))`] : []),
    `const inside = { answer: answerInside, channels: { ...channelErrors, byName: (name: string): unknown => Reflect.get(classes, name) }${jobs ? ', runJob: runObjectJob.bind(null, classes)' : ''} }`,
    ...entries.map(([name], index) =>
      database
        ? `export const ${name} = exportDurableObject(object${index}, { ...inside, tables: objectTables(object${index}, ${JSON.stringify(migrations.get(name) ?? [])}) })`
        : `export const ${name} = exportDurableObject(object${index}, inside)`,
    ),
    '',
  ].join('\n')
}

export function renderClasses(
  classes: AppClasses,
  fileModels: boolean,
): string {
  const values = `{ ${[...classes.keys()].join(', ')} }`

  return [
    generatedNotice,
    `import { setClasses } from './loaded-classes.js'`,
    ...(fileModels
      ? [`import { connectFileModels } from '@pistonjs/storage/fields'`]
      : []),
    ...[...classes].map(
      ([name, file]) => `import { ${name} } from '${importPath(file)}'`,
    ),
    '',
    ...(fileModels
      ? [
          `const classes = ${values}`,
          'setClasses(classes)',
          'connectFileModels(classes)',
        ]
      : [`setClasses(${values})`]),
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
