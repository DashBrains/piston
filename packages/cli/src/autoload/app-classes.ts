import { globSync } from 'node:fs'
import path from 'node:path'
import { normalizePath } from 'vite'
import { pistonNames } from './piston-names.js'

/** Absolute file paths by the name of the class that each file holds. */
export type AppClasses = ReadonlyMap<string, string>

/** Finds the classes in `app/`. A file name is its class name in snake case. */
export function findAppClasses(root: string): AppClasses {
  const files = globSync('app/**/*.ts', { cwd: root })
    .filter((file) => !file.endsWith('.d.ts'))
    .sort()

  const classes = new Map<string, string>()

  for (const file of files) {
    const name = classNameOf(file)
    const other = classes.get(name)

    if (other !== undefined) {
      throw new Error(
        `${path.relative(root, other)} and ${file} would both hold a class named ${name}. Rename one of them.`,
      )
    }

    if (pistonNames.has(name) || name in globalThis) {
      throw new Error(
        `${file} would hold a class named ${name}, but ${pistonNames.has(name) ? 'Piston' : 'JavaScript'} already uses that name. Rename the file and its class.`,
      )
    }

    classes.set(name, normalizePath(path.join(root, file)))
  }

  return classes
}

function classNameOf(file: string): string {
  return path
    .basename(file, '.ts')
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
}
