import { readFileSync } from 'node:fs'
import path from 'node:path'
import { walk } from 'oxc-walker'
import { parseSync } from 'vite'
import { applicationPackages, objectsPackage } from '../application-packages.js'
import { type AppClasses, findAppClasses } from './app-classes.js'

export const objectsDirectory = 'app/objects/'

/** Looks for the opt-in before adding the registry's runtime import. */
export function hasObjectLookup(root: string, classes: AppClasses): boolean {
  for (const file of classes.values()) {
    if (!file.startsWith(objectsDirectory)) continue

    const fullPath = path.join(root, file)
    const { program } = parseSync(fullPath, readFileSync(fullPath, 'utf8'))
    let found = false

    walk(program, {
      enter(node) {
        if (
          node.type !== 'PropertyDefinition' ||
          !node.static ||
          node.value === null
        )
          return

        if (
          node.key.type === 'Identifier' &&
          !node.computed &&
          node.key.name === 'lookup'
        )
          found = true
        if (node.key.type === 'Literal' && node.key.value === 'lookup')
          found = true
      },
    })

    if (found) return true
  }

  return false
}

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

/** Finds the Durable Object classes that the files hold now. */
export function readObjectClasses(root: string): AppClasses {
  return findObjectClasses(
    root,
    findAppClasses(root),
    applicationPackages(root),
  )
}

/** Compares the Durable Objects in the files with the ones found before. */
export function objectsChanged(root: string, before: AppClasses): boolean {
  const now = readObjectClasses(root)

  return (
    now.size !== before.size ||
    [...now].some(([name, file]) => before.get(name) !== file)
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
