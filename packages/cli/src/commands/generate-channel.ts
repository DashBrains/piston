import { objectsPackage } from '../application-packages.js'
import { type Command } from './command.js'
import { generatorArgs } from './generator-options.js'

export const generateChannel: Command = {
  name: 'generate channel',
  usage: [
    [
      '<name> [field ...] [--object <name>]',
      'Write a WebSocket channel class and test',
    ],
  ],
  requires: objectsPackage,
  read(args) {
    const options = generatorArgs(args, 'channel')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateChannelFiles } = await import('../generators/index.js')

      await generateChannelFiles(
        root,
        options.name,
        options.rest,
        options.values,
      )
    }
  },
}
