import { parseArgs } from 'node:util'
import { type Command } from './command.js'

export const routes: Command = {
  name: 'routes',
  usage: [
    ['[filter] [--json]', 'List every route with its controller and action'],
  ],
  read(args) {
    const options = readOptions(args)

    if (options === undefined) return undefined

    return async (root) => {
      const { listRoutes } = await import('../routes/index.js')
      await listRoutes(root, options)
    }
  },
}

function readOptions(
  args: string[],
): { filter: string | undefined; json: boolean } | undefined {
  try {
    const { positionals, values } = parseArgs({
      args,
      options: { json: { type: 'boolean', default: false } },
      allowPositionals: true,
    })

    if (positionals.length > 1) return undefined

    return { filter: positionals[0], json: values.json }
  } catch (error) {
    if (!(error instanceof Error)) throw error

    process.stderr.write(`${error.message}\n`)

    return undefined
  }
}
