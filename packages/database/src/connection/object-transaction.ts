import { type AsyncLocalStorage } from 'node:async_hooks'
import { type ObjectConnection } from './object-connection.js'

const tracked = new WeakSet<DurableObjectStorage>()

/** Defers external data removal until the enclosing SQLite transaction commits. */
export function trackObjectTransactions(
  storage: DurableObjectStorage,
  current: AsyncLocalStorage<ObjectConnection>,
): void {
  if (tracked.has(storage)) return

  const transaction = storage.transaction.bind(storage)

  storage.transaction = async (callback) => {
    const connection = current.getStore()

    if (connection?.storage !== storage) return transaction(callback)

    let afterCommit: ObjectConnection['afterCommit']

    const result = await transaction(async (txn) => {
      // Each attempt owns its removals. New files from a rollback stay in
      // the object's prefix until the object is destroyed.
      const removals: NonNullable<typeof afterCommit> = []
      afterCommit = removals

      const rollback = txn.rollback.bind(txn)

      txn.rollback = () => {
        rollback()
        afterCommit = undefined
      }

      return current.run({ ...connection, afterCommit: removals }, () =>
        callback(txn),
      )
    })

    if (afterCommit !== undefined) {
      if (connection.afterCommit !== undefined) {
        connection.afterCommit.push(...afterCommit)
      } else {
        for (const remove of afterCommit) await remove()
      }
    }

    return result
  }

  tracked.add(storage)
}
