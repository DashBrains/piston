import { readFileSync } from 'node:fs'
import path from 'node:path'
import { pluralName, singularName, snakeCase } from '@pistonjs/core/names'
import {
  applicationPackages,
  objectsPackage,
  requireApplication,
} from '../application-packages.js'
import { findAppClasses } from '../autoload/app-classes.js'
import { findObjectClasses } from '../autoload/objects.js'
import { literal } from './field-values.js'
import { parseFields, type ScalarField } from './fields.js'
import { generatorName, requireAvailable } from './names.js'
import { fieldShape } from './templates.js'
import { FilePlan, type GeneratedFile, type WriteOptions } from './writer.js'

const applicationChannelPath = 'app/channels/application_channel.ts'

const applicationChannelContent =
  'export abstract class ApplicationChannel extends Channel {}\n'

export interface ChannelOptions extends WriteOptions {
  readonly object?: string | undefined
}

export async function generateChannelFiles(
  root: string,
  input: string,
  arguments_: readonly string[],
  options: ChannelOptions,
): Promise<void> {
  requireApplication(root, objectsPackage)

  const name = generatorName(input, 'channel')

  const fields = parseFields(arguments_, 'channel').filter(
    (field): field is ScalarField => field.type !== 'references',
  )

  const objectClass =
    options.object === undefined
      ? name.className.slice(0, -'Channel'.length)
      : generatorName(options.object, 'object').className

  const classes = findAppClasses(root)
  requireAvailable(name, classes)

  const objects = findObjectClasses(root, classes, applicationPackages(root))
  const objectFile = objects.get(objectClass)

  if (objectFile === undefined) {
    const hint =
      options.object === undefined
        ? `, or pass --object <Name> to use an existing object`
        : ''

    throw new Error(
      `No Durable Object class named ${objectClass} exists in app/objects/. Run piston generate object ${objectClass} first${hint}.`,
    )
  }

  const property = objectClass.charAt(0).toLowerCase() + objectClass.slice(1)
  const lookup = readLookupKeys(path.join(root, objectFile))
  const channelStem = name.stem.replace(/_channel$/, '')
  const objectStem = snakeCase(objectClass)
  const segment = pluralName(singularName(objectStem))
  const suffix = channelStem === objectStem ? 'live' : channelStem
  const routePath = `/${segment}/:id/${suffix}`

  const channel: GeneratedFile = {
    path: name.path,
    content: renderChannel(name.className, property, objectClass, fields),
  }

  const files: GeneratedFile[] = [
    ...(classes.has('ApplicationChannel')
      ? []
      : [{ path: applicationChannelPath, content: applicationChannelContent }]),
    channel,
    {
      path: `test/channels/${name.stem}_test.ts`,
      content: renderChannelTest(
        name.className,
        objectClass,
        property,
        segment,
        suffix,
        lookup,
      ),
    },
  ]

  const plan = new FilePlan(root, options)
  await plan.collect(files)
  await plan.write()

  if (!options['dry-run'] && !plan.keeps(channel)) {
    const selector =
      lookup === undefined
        ? `(c) => ${objectClass}.named(c.req.param('id'))`
        : `(c) => ${objectClass}.find(c.req.param('id'))`

    process.stdout.write(
      [
        '',
        'Add this route to config/routes.ts:',
        '',
        `  r.inside(${objectClass}, ${selector}, (r) => {`,
        `    r.channel(${literal(routePath)}, ${name.className})`,
        '  })',
        '',
      ].join('\n'),
    )
  }
}

function renderChannel(
  className: string,
  property: string,
  objectClass: string,
  fields: readonly ScalarField[],
): string {
  const base = `ApplicationChannel.in({ ${property}: ${objectClass} })`

  const authorize = [
    '  authorize() {',
    '    // Return the member data to accept the connection, or false to refuse it.',
    '    return false',
    '  }',
  ].join('\n')

  if (fields.length === 0) {
    return `export class ${className} extends ${base} {\n${authorize}\n}\n`
  }

  const shape = fieldShape('channel', fields)

  return [
    "import * as z from 'zod'",
    '',
    `export class ${className} extends ${base}.message(${shape}) {`,
    authorize,
    '',
    '  received() {}',
    '}',
    '',
  ].join('\n')
}

function renderChannelTest(
  className: string,
  objectClass: string,
  property: string,
  segment: string,
  suffix: string,
  lookup: readonly string[] | undefined,
): string {
  const instance = property === 'response' ? 'object' : property

  const setup =
    lookup === undefined
      ? []
      : [
          `  const ${instance} = await ${objectClass}.create(${renderLookupInput(lookup)})`,
          '',
        ]

  const target =
    lookup === undefined
      ? literal(`/${segment}/sample/${suffix}`)
      : `\`/${segment}/\${${instance}.id}/${suffix}\``

  return [
    "import { expect, test } from 'vitest'",
    '',
    `test('${className} refuses connections until authorize() allows them', async () => {`,
    ...setup,
    `  const response = await request.get(${target}, undefined, {`,
    "    headers: { upgrade: 'websocket' },",
    '  })',
    '',
    '  expect(response.status).toBe(403)',
    '})',
    '',
  ].join('\n')
}

function renderLookupInput(keys: readonly string[]): string {
  if (keys.length === 0) return ''

  const pairs = keys.map((key) => {
    const property = /^[a-z_$][a-z0-9_$]*$/i.test(key) ? key : literal(key)

    return `${property}: ${literal(`sample-${snakeCase(key)}`)}`
  })

  return `{ ${pairs.join(', ')} }`
}

/** The keys of `static lookup`, or nothing for an object with a name. */
function readLookupKeys(file: string): readonly string[] | undefined {
  const source = readFileSync(file, 'utf8')

  const list = /\bstatic\s+(?:readonly\s+)?lookup\s*=\s*\[([^\]]*)\]/.exec(
    source,
  )

  if (list === null) return undefined

  return Array.from(
    (list[1] ?? '').matchAll(/['"]([^'"]+)['"]/g),
    ([, key]) => key ?? '',
  )
}
