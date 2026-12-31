import { globSync } from 'node:fs'
import path from 'node:path'
import { reservedPistonNames } from './piston-names.js'
import { isRuntimeGlobal } from './runtime-types.js'
import { typescriptNames } from './typescript-names.js'

/** Paths inside the application by the name of the class that each file holds. */
export type AppClasses = ReadonlyMap<string, string>

/** Finds the classes in `app/`. A file name is its class name in snake case. */
export function findAppClasses(root: string): AppClasses {
  const files = globSync('app/**/*.ts', { cwd: root })
    .filter((file) => !file.endsWith('.d.ts'))
    .map((file) => file.split(path.sep).join('/'))
    .sort()

  const classes = new Map<string, string>()

  for (const file of files) {
    const name = classNameOf(file)
    const other = classes.get(name)

    if (other !== undefined) {
      throw new Error(
        `${other} and ${file} would both hold a class named ${name}. Rename one of them.`,
      )
    }

    const owner = ownerOf(name)

    if (owner !== undefined) {
      throw new Error(
        `${file} would hold a class named ${name}, but ${owner} already uses that name. Rename the file and its class.`,
      )
    }

    classes.set(name, file)
  }

  return classes
}

export function classNameOf(file: string): string {
  const name = path.posix.basename(file, '.ts')

  if (!/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/.test(name)) {
    throw new Error(
      `${file} needs a name in snake case, such as mail_service.ts for a class named MailService.`,
    )
  }

  return name
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
}

function ownerOf(name: string): string | undefined {
  if (reservedPistonNames.has(name)) return 'Piston'
  if (isRuntimeGlobal(name)) return 'the Workers runtime'
  if (typescriptNames.has(name)) return 'TypeScript'
}
