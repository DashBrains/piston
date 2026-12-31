import { type DevOptions } from '../dev/index.js'
import { type Command } from './command.js'

export const dev: Command = {
  name: 'dev',
  usage: [
    [
      '[--port <port>] [--host [host]] [--open]',
      'Start the local development server',
    ],
  ],
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { startDevServer } = await import('../dev/index.js')
      await startDevServer(root, options)
    }
  },
}

function readOptions(args: string[]): DevOptions | undefined {
  let port: number | undefined
  let host: string | boolean | undefined
  let open: string | boolean | undefined

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]

    if (arg === undefined) continue

    if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg.startsWith('--port=')
        ? arg.slice('--port='.length)
        : args[++index]

      if (raw === undefined || !/^\d+$/.test(raw)) return undefined

      const parsed = Number(raw)

      if (parsed > 65_535) return undefined

      port = parsed
      continue
    }

    if (arg === '--host' || arg.startsWith('--host=')) {
      const value = readOptionalValue(arg, '--host=', args, index)

      if (value === undefined) return undefined

      host = value.result
      index += value.consumed
      continue
    }

    if (arg === '--open' || arg.startsWith('--open=')) {
      const value = readOptionalValue(arg, '--open=', args, index)

      if (value === undefined) return undefined

      open = value.result
      index += value.consumed
      continue
    }

    return undefined
  }

  return { port, host, open }
}

function readOptionalValue(
  arg: string,
  prefix: string,
  args: readonly string[],
  index: number,
): { result: string | boolean; consumed: number } | undefined {
  if (arg.startsWith(prefix)) {
    const value = arg.slice(prefix.length)

    return value === '' ? undefined : { result: value, consumed: 0 }
  }

  const next = args[index + 1]

  if (next !== undefined && !next.startsWith('-')) {
    return { result: next, consumed: 1 }
  }

  return { result: true, consumed: 0 }
}
