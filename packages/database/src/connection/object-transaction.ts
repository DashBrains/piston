type Removal = () => Promise<void>

interface Transaction {
  readonly removals: Removal[]
  isRolledBack: boolean
}

const openTransactions = new WeakMap<DurableObjectStorage, Transaction[]>()

/**
 * Makes `deferRemoval` know the storage's transactions. They are kept for the
 * storage and not for a call, because every write to it joins the open one.
 */
export function trackObjectTransactions(storage: DurableObjectStorage): void {
  if (openTransactions.has(storage)) return

  const open: Transaction[] = []
  const transaction = storage.transaction.bind(storage)
  openTransactions.set(storage, open)

  storage.transaction = async (callback) => {
    const current: Transaction = { removals: [], isRolledBack: false }

    const result = await transaction((txn) => {
      const rollback = txn.rollback.bind(txn)

      txn.rollback = () => {
        current.isRolledBack = true
        rollback()
      }

      open.push(current)

      return callback(txn)
    }).finally(() => {
      const index = open.indexOf(current)

      if (index !== -1) open.splice(index, 1)
    })

    if (current.isRolledBack) return result

    const outer = open.at(-1)

    if (outer !== undefined) {
      outer.removals.push(...current.removals)
    } else {
      for (const remove of current.removals) await remove()
    }

    return result
  }
}

/**
 * Keeps a removal until the outermost open transaction commits, and drops it
 * when that one rolls back. Returns false when none is open.
 */
export function deferRemoval(
  storage: DurableObjectStorage,
  remove: Removal,
): boolean {
  const transaction = openTransactions.get(storage)?.at(-1)
  transaction?.removals.push(remove)

  return transaction !== undefined
}

export function hasOpenObjectTransaction(
  storage: DurableObjectStorage,
): boolean {
  return openTransactions.get(storage)?.at(-1) !== undefined
}
