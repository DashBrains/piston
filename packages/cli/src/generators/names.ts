import { pluralName, singularName, snakeCase } from '@pistonjs/core/names'
import {
  appNameOf,
  isFactoryFile,
  ownerOf,
  type AppClasses,
} from '../autoload/app-classes.js'

export interface GeneratorName {
  readonly className: string
  readonly stem: string
  readonly path: string
}

type Kind =
  | 'model'
  | 'form'
  | 'error'
  | 'controller'
  | 'job'
  | 'object'
  | 'channel'
  | 'policy'

export function modelName(input: string, forcePlural = false): GeneratorName {
  const name = generatorName(input, 'model', forcePlural)
  const normalized = snakeCase(input)

  if (name.stem !== normalized) {
    const original = appNameOf(`app/models/${normalized}.ts`)

    process.stdout.write(
      `Using ${name.className} as the model name. Use --force-plural to keep ${original}.\n`,
    )
  }

  return name
}

export function generatorName(
  input: string,
  kind: Kind,
  forcePlural = false,
): GeneratorName {
  if (!/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/i.test(input)) {
    throw new Error(
      `${input}: Give the ${kind} a name in PascalCase or snake_case.`,
    )
  }

  const normalized = snakeCase(input)

  const stem = {
    model: () => (forcePlural ? normalized : singularName(normalized)),
    form: () => normalized.replace(/_forms?$/, ''),
    controller: () => normalized.replace(/_controller$/, ''),
    job: () => normalized.replace(/_jobs?$/, ''),
    channel: () => normalized.replace(/_channels?$/, ''),
    error: () => normalized,
    object: () => normalized,
    policy: () => normalized,
  }[kind]()

  const file =
    kind === 'form' ||
    kind === 'controller' ||
    kind === 'job' ||
    kind === 'channel' ||
    kind === 'policy'
      ? `${stem}_${kind}`
      : stem

  const path = `app/${pluralName(kind)}/${file}.ts`
  const className = appNameOf(path)

  const owner = ownerOf(className)

  if (owner !== undefined) {
    throw new Error(
      `${input}: ${owner} already uses that name. Choose another name.`,
    )
  }

  if (
    className === 'ApplicationModel' ||
    className === 'ApplicationController' ||
    className === 'ApplicationJob' ||
    className === 'ApplicationObject' ||
    className === 'ApplicationChannel' ||
    className === 'ApplicationPolicy'
  ) {
    throw new Error(`${input}: Piston uses ${className} as a base class.`)
  }

  return { className, stem: file, path }
}

export function requireAvailable(
  name: Pick<GeneratorName, 'className' | 'path'>,
  classes: AppClasses,
): void {
  const existing = classes.get(name.className) ?? ownerOf(name.className)

  if (existing !== undefined && existing !== name.path) {
    throw new Error(
      `${existing} already defines ${name.className}. Choose another name.`,
    )
  }
}

export function requireGeneratedNames(
  paths: readonly string[],
  classes: AppClasses,
): void {
  const names = new Map(classes)

  for (const path of paths) {
    if (!path.startsWith('app/') && !isFactoryFile(path)) continue

    const className = appNameOf(path)

    requireAvailable({ className, path }, names)
    names.set(className, path)
  }
}
