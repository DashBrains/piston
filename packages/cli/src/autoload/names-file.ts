import {
  databasePackage,
  jobsPackage,
  objectsPackage,
  storagePackage,
} from '../application-packages.js'
import { databaseBinding } from '../database/binding.js'
import { storageBinding } from '../storage/binding.js'
import { cloudflareConfigFile } from '../worker-settings.js'
import { type AppClasses } from './app-classes.js'
import { typeDeclarationsFor } from './piston-names.js'

export const generatedNotice =
  '// Written by Piston. Do not edit or commit this file.'

/**
 * Lists the autoloaded names. An import alias carries a class, its type and its
 * type parameters, so nothing else about the class is generated. `GlobalProps`
 * gives `exports.default` its type in `cloudflare:workers`.
 */
export function renderNames(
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

  const bucketType = classes.has('R2Bucket') ? 'CloudflareR2Bucket' : 'R2Bucket'
  const queueType = classes.has('Queue') ? 'CloudflareQueue' : 'Queue'

  const bindings = [
    ...(packages.has(databasePackage)
      ? [`      ${databaseBinding}: ${databaseType}`]
      : []),
    ...(packages.has(storagePackage)
      ? [`      ${storageBinding}: ${bucketType}`]
      : []),
    ...(packages.has(jobsPackage)
      ? [
          `      JOBS: ${queueType}<import('@pistonjs/jobs/worker').JobMessage>`,
          `      FAILED_JOBS: ${queueType}<import('@pistonjs/jobs/worker').FailedJobMessage>`,
        ]
      : []),
  ]

  const frameworkBindings = [
    ...(packages.has(databasePackage) ? [`'${databaseBinding}'`] : []),
    ...(packages.has(storagePackage) ? [`'${storageBinding}'`] : []),
    ...(packages.has(jobsPackage) ? ["'JOBS'", "'FAILED_JOBS'"] : []),
  ]

  const omit = frameworkBindings.join(' | ') || 'never'

  return [
    ...globalNames(sources),
    ...typeDeclarationsFor(packages),
    '  namespace Cloudflare {',
    ...(hasCloudflareConfig || bindings.length > 0
      ? [
          hasCloudflareConfig
            ? `    interface Env extends Omit<import('@pistonjs/cli/config').ConfigEnv<typeof import('${importPath(cloudflareConfigFile)}').default>, ${omit}> {`
            : '    interface Env {',
          ...bindings,
          '    }',
        ]
      : []),
    '    interface GlobalProps {',
    `      mainModule: typeof import('./worker.js')`,
    ...(packages.has(objectsPackage)
      ? [
          `      durableNamespaces: Exclude<keyof typeof import('./worker.js'), 'default'>`,
        ]
      : []),
    '    }',
    '  }',
    '}',
    ...(packages.has(storagePackage) && hasCloudflareConfig
      ? [
          '',
          `declare module '@pistonjs/storage' {`,
          '  interface DeclaredBuckets {',
          `    readonly names: import('@pistonjs/cli/config').ConfigBucketNames<typeof import('${importPath(cloudflareConfigFile)}').default>`,
          '  }',
          '}',
        ]
      : []),
    '',
  ].join('\n')
}

export function globalNames(sources: ReadonlyMap<string, string>): string[] {
  const modules = [...new Set(sources.values())]

  return [
    generatedNotice,
    ...modules.map(
      (from, index) => `import * as module${index} from '${from}'`,
    ),
    '',
    'declare global {',
    ...[...sources].map(
      ([name, from]) =>
        `  export import ${name} = module${modules.indexOf(from)}.${name}`,
    ),
  ]
}

/** TypeScript and Vite resolve the output extension to the source file. */
export function importPath(file: string): string {
  return `../${file.replace(/\.tsx?$/, '.js')}`
}
