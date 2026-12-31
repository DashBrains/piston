import { singularName, snakeCase } from '@pistonjs/core/names'
import { appNameOf, ownerOf, type AppClasses } from '../autoload/app-classes.js'

export interface GeneratorName {
  readonly className: string
  readonly stem: string
  readonly path: string
}

type Kind = 'model' | 'form' | 'error'

export function generatorName(input: string, kind: Kind): GeneratorName {
  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/i.test(input)) {
    throw new Error(
      `${input}: Give the ${kind} a name in PascalCase or snake_case.`,
    )
  }

  const normalized = snakeCase(input)
  const base = kind === 'form' ? normalized.replace(/_form$/, '') : normalized
  const stem = singularName(base)
  const file = kind === 'form' ? `${stem}_form` : stem
  const path = `app/${kind}s/${file}.ts`
  const className = appNameOf(path)

  const owner =
    ownerOf(input) ??
    ownerOf(appNameOf(`app/${normalized}.ts`)) ??
    ownerOf(className) ??
    (['ApplicationError', 'ApplicationForm', 'RouteNotFound', 'Form'].includes(
      className,
    )
      ? 'Piston'
      : undefined)

  if (owner !== undefined) {
    throw new Error(
      `${input}: ${owner} already uses that name. Choose another name.`,
    )
  }

  if (className === 'ApplicationModel') {
    throw new Error(`${input}: Piston uses ${className} as a base class.`)
  }

  return { className, stem: file, path }
}

export function requireAvailable(
  name: GeneratorName,
  classes: AppClasses,
): void {
  const existing = classes.get(name.className)

  if (existing !== undefined && existing !== name.path) {
    throw new Error(
      `${existing} already defines ${name.className}. Choose another name.`,
    )
  }
}
