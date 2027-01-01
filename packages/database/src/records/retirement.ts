import { type ObjectConnection, deferRemoval } from '../connection/index.js'
import { type EffectFields, type FieldEffects } from '../fields/index.js'

/** Collects keys from row values, grouped by the function that removes them. */
export class Retirement {
  readonly #keys = new Map<FieldEffects['remove'], Set<string>>()

  add(effects: EffectFields, row: Readonly<Record<string, unknown>>): void {
    for (const [field, hook] of effects) {
      this.addValue(hook, row[field])
    }
  }

  addValue(hook: FieldEffects, value: unknown): void {
    const key = hook.key(value)

    if (key === undefined) return

    const keys = this.#keys.get(hook.remove) ?? new Set<string>()
    keys.add(key)
    this.#keys.set(hook.remove, keys)
  }

  async remove(connection?: ObjectConnection): Promise<void> {
    if (this.#keys.size === 0) return

    const storage = connection?.storage
    const remove = (): Promise<void> => this.#remove(storage)

    if (storage !== undefined && deferRemoval(storage, remove)) return

    await remove()
  }

  async #remove(storage?: DurableObjectStorage): Promise<void> {
    try {
      await storage?.sync()
    } catch (error) {
      reportCleanupFailure(
        'Could not confirm the database write before removing field data.',
        error,
      )

      return
    }

    for (const [remove, keys] of this.#keys) {
      try {
        await remove([...keys])
      } catch (error) {
        reportCleanupFailure('Could not remove field data.', error)
      }
    }
  }
}

function reportCleanupFailure(message: string, cause: unknown): void {
  // eslint-disable-next-line no-console -- Cleanup cannot change the result of a committed write.
  console.error(new Error(message, { cause }))
}
