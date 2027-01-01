interface WorkerSocket extends WebSocket {
  accept(): void
}

export interface BrowserConnection {
  send(data: unknown): void
  receive(): Promise<unknown>
  close(): Promise<void>
}

const timeout = 2_000

export async function acceptConnection(
  path: string,
  response: Response & { readonly webSocket?: WorkerSocket | null },
): Promise<BrowserConnection> {
  const socket = response.webSocket

  if (response.status !== 101 || socket == null) {
    throw new Error(
      `WebSocket upgrade for ${path} failed with status ${response.status}: ${await response.text()}`,
    )
  }

  const messages: unknown[] = []
  const readers = new Set<ReturnType<typeof Promise.withResolvers<unknown>>>()
  const closed = Promise.withResolvers<void>()
  let failure: Error | undefined

  function stop(error: Error): void {
    failure = error
    closed.resolve()
    for (const reader of readers) reader.reject(error)
  }

  socket.addEventListener('message', ({ data }) => {
    const reader = readers.values().next().value

    if (reader === undefined) {
      messages.push(data)
    } else {
      readers.delete(reader)
      reader.resolve(data)
    }
  })

  socket.addEventListener('close', ({ code, reason }) => {
    stop(
      new Error(
        `WebSocket for ${path} closed with code ${code}${reason ? `: ${reason}` : ''}.`,
      ),
    )
  })

  socket.addEventListener('error', () => {
    stop(new Error(`WebSocket for ${path} failed.`))
  })

  socket.accept()

  return {
    send(data) {
      const message = JSON.stringify(data)

      if (message === undefined)
        throw new TypeError('A WebSocket message must be a JSON value.')

      socket.send(message)
    },
    async receive() {
      if (messages.length > 0) return decodeMessage(messages.shift(), path)
      if (failure !== undefined) throw failure

      const reader = Promise.withResolvers<unknown>()
      readers.add(reader)

      const timer = setTimeout(() => {
        reader.reject(
          new Error(
            `No WebSocket message arrived for ${path} within ${timeout} ms.`,
          ),
        )
      }, timeout)

      try {
        return decodeMessage(await reader.promise, path)
      } finally {
        clearTimeout(timer)
        readers.delete(reader)
      }
    },
    async close() {
      if (failure !== undefined) return

      const limit = Promise.withResolvers<never>()

      const timer = setTimeout(() => {
        limit.reject(
          new Error(
            `WebSocket for ${path} did not close within ${timeout} ms.`,
          ),
        )
      }, timeout)

      try {
        socket.close(1000)
        await Promise.race([closed.promise, limit.promise])
      } finally {
        clearTimeout(timer)
      }
    },
  }
}

function decodeMessage(data: unknown, path: string): unknown {
  if (typeof data !== 'string') {
    throw new TypeError(`WebSocket for ${path} received a binary message.`)
  }

  try {
    return JSON.parse(data)
  } catch (cause) {
    throw new Error(`WebSocket for ${path} received invalid JSON.`, { cause })
  }
}
