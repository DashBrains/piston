import { globSync } from 'node:fs'
import path from 'node:path'
import { reservedPistonNames } from './piston-names.js'
import { isRuntimeGlobal } from './runtime-types.js'
import { typescriptNames } from './typescript-names.js'

/** Paths inside the application by class or view name. */
export type AppClasses = ReadonlyMap<string, string>

/** Finds classes and views in `app/`. */
export function findAppClasses(root: string): AppClasses {
  const files = globSync(['app/**/*.ts', 'app/views/**/*.tsx'], { cwd: root })
    .filter((file) => !file.endsWith('.d.ts'))
    .map((file) => file.split(path.sep).join('/'))
    .sort()

  const classes = new Map<string, string>()

  for (const file of files) {
    const name = appNameOf(file)
    const kind = isViewFile(file) ? 'view' : 'class'
    const other = classes.get(name)

    if (other !== undefined) {
      throw new Error(
        `${other} and ${file} would both hold a ${kind} named ${name}. Rename one of them.`,
      )
    }

    const owner = ownerOf(name)

    if (owner !== undefined) {
      throw new Error(
        `${file} would hold a ${kind} named ${name}, but ${owner} already uses that name. Rename the file and its ${kind}.`,
      )
    }

    classes.set(name, file)
  }

  return classes
}

export function isViewFile(file: string): boolean {
  return file.startsWith('app/views/')
}

export function appNameOf(file: string): string {
  const stem = file.replace(/\.tsx?$/, '')

  const parts = isViewFile(file)
    ? stem.split('/').slice(2)
    : [path.posix.basename(stem)]

  if (parts.some((part) => !/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(part))) {
    if (isViewFile(file)) {
      throw new Error(`${file} needs folders and a file name in snake case.`)
    }

    throw new Error(
      `${file} needs a name in snake case, such as mail_service.ts for a class named MailService.`,
    )
  }

  return parts
    .flatMap((part) => part.split('_'))
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
}

function ownerOf(name: string): string | undefined {
  if (reservedPistonNames.has(name)) return 'Piston'
  if (isRuntimeGlobal(name)) return 'the Workers runtime'
  if (typescriptNames.has(name)) return 'TypeScript'
}
