import { readFileSync } from 'node:fs'
import path from 'node:path'
import { parseSync } from 'vite'
import { objectsPackage } from '../application-packages.js'
import { type AppClasses } from './app-classes.js'

export const objectsDirectory = 'app/objects/'

/**
 * Finds the Durable Object classes that the Worker exports. The application's
 * base class and abstract classes have no instances of their own.
 */
export function findObjectClasses(
  root: string,
  classes: AppClasses,
  packages: ReadonlySet<string>,
): AppClasses {
  const files = [...classes].filter(([, file]) =>
    file.startsWith(objectsDirectory),
  )

  if (files.length > 0 && !packages.has(objectsPackage)) {
    throw new Error(
      `${objectsDirectory} holds Durable Objects, but the application does not depend on ${objectsPackage}. Add it to package.json.`,
    )
  }

  return new Map(
    files.filter(
      ([name, file]) =>
        name !== 'ApplicationObject' &&
        !isAbstract(path.join(root, file), name),
    ),
  )
}

function isAbstract(file: string, name: string): boolean {
  const { program } = parseSync(file, readFileSync(file, 'utf8'))

  return program.body.some((node) => {
    const declaration =
      node.type === 'ExportNamedDeclaration' ? node.declaration : node

    return (
      declaration?.type === 'ClassDeclaration' &&
      declaration.id?.name === name &&
      declaration.abstract === true
    )
  })
}
