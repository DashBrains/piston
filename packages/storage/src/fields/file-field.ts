import { type FieldEffects } from '@pistonjs/database'
import { type NotNull } from 'drizzle-orm'
import {
  type SQLiteColumnBuilderBase,
  customType,
} from 'drizzle-orm/sqlite-core'
import { type RefinementCtx, type ZodFile, custom, file as zodFile } from 'zod'
import { removeFiles, storeFile } from './file-storage.js'
import {
  acceptedTypes,
  claimedType,
  detectType,
  normalizedType,
} from './media-types.js'
import {
  StoredFile,
  fromFile,
  fromMetadata,
  pendingFile,
  storedMetadata,
} from './stored-file.js'

type Size = number | `${number}kb` | `${number}mb`

/**
 * Reading a form holds each of its files about four times. In workerd, four
 * uploads of 5 MB at once took 90 MB of the 128 MB that they share.
 */
const defaultMaximum = 5 * 1024 * 1024

const column = customType<{ data: StoredFile; driverData: string }>({
  dataType: () => 'text',
  toDriver: (value) => JSON.stringify(value[storedMetadata]()),
  fromDriver: (value) => StoredFile[fromMetadata](JSON.parse(value)),
})

interface Rules {
  readonly maximum: number
  readonly types?: readonly string[]
  readonly required?: boolean
}

export class FileField<
  B extends SQLiteColumnBuilderBase,
  Hidden extends boolean,
> {
  declare readonly _: B
  declare readonly '~values': File | StoredFile
  declare readonly '~request': File

  readonly '~effects': FieldEffects
  readonly isRequiredText = false
  readonly #rules: Rules

  constructor(
    rules: Rules,
    readonly isHidden: Hidden,
  ) {
    this.#rules = rules

    this['~effects'] = {
      value: custom<StoredFile>((value) => value instanceof StoredFile, {
        error: 'Must be a file',
      }).transform(async (value, ctx) => {
        const source = value[pendingFile]()
        const type = await checkedType(rules, source ?? value, ctx)

        if (type === undefined) return value

        return source === undefined ? value : StoredFile[fromFile](source, type)
      }),
      assign: (value) =>
        value instanceof File ? StoredFile[fromFile](value) : value,
      key: (value) => (value instanceof StoredFile ? value.key : undefined),
      prepare: storeFile,
      remove: removeFiles,
    }
  }

  /** Limits the detected content type. Aliases of a listed type also match. */
  mime(types: readonly string[]): FileField<B, Hidden> {
    if (types.length === 0) throw new TypeError('Name at least one MIME type.')

    return new FileField(
      { ...this.#rules, types: types.map(claimedType) },
      this.isHidden,
    )
  }

  /** Limits the file to this many bytes, using 1024 bytes per KB. */
  max(limit: Size): FileField<B, Hidden> {
    return new FileField(
      { ...this.#rules, maximum: byteLimit(limit) },
      this.isHidden,
    )
  }

  required(): FileField<NotNull<B>, Hidden> {
    return new FileField({ ...this.#rules, required: true }, this.isHidden)
  }

  hidden(): FileField<B, true> {
    return new FileField(this.#rules, true)
  }

  initialValue(): null {
    return null
  }

  toColumn(name: string): ReturnType<typeof column> {
    const built = column(name)

    return this.#rules.required ? built.notNull() : built
  }

  toZod(): ZodFile {
    const { types } = this.#rules

    const schema = zodFile({
      error: ({ code, input }) => {
        if (code !== 'invalid_type') return undefined

        return input === undefined || input === null || input === ''
          ? 'Required'
          : 'Must be a file'
      },
    }).superRefine(async (value, ctx) => {
      // Zod checks instanceof File but its portable type omits Blob methods.
      await checkedType(this.#rules, value as File, ctx)
    })

    // Zod's own mime() would check the type that the browser claims. This only
    // lists the types, which a form shows in its input.
    if (types !== undefined)
      Object.assign(schema._zod.bag, { mime: acceptedTypes(types) })

    return schema
  }
}

/** Stores a record's file in R2 and its metadata in one text column. */
export function file(): FileField<ReturnType<typeof column>, false> {
  return new FileField({ maximum: defaultMaximum }, false)
}

function byteLimit(limit: Size): number {
  const bytes =
    typeof limit === 'number'
      ? limit
      : Number(limit.slice(0, -2)) * (limit.endsWith('mb') ? 1024 ** 2 : 1024)

  if (!Number.isFinite(bytes) || bytes < 0) {
    throw new TypeError(
      'A file maximum must be a nonnegative size in bytes, kb or mb.',
    )
  }

  return bytes
}

async function checkedType(
  rules: Rules,
  value: File | StoredFile,
  ctx: RefinementCtx,
): Promise<string | undefined> {
  if (value.size > rules.maximum) {
    ctx.addIssue({
      code: 'too_big',
      origin: 'file',
      maximum: rules.maximum,
      inclusive: true,
      input: value,
    })

    return undefined
  }

  const result =
    value instanceof File ? await detectType(value) : { type: value.type }

  if ('error' in result) {
    ctx.addIssue({ code: 'custom', message: result.error, input: value })

    return undefined
  }

  const detected = normalizedType(result.type)

  if (
    rules.types !== undefined &&
    !rules.types.some((type) => normalizedType(type) === detected)
  ) {
    ctx.addIssue({
      code: 'invalid_value',
      values: [...rules.types],
      input: value,
    })

    return undefined
  }

  return result.type
}
