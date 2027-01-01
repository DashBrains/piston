import { databasePackage } from '../application-packages.js'
import { type Command } from './command.js'
import { fixedModelOptions } from './generator-options.js'

export const generateAuth: Command = {
  name: 'generate auth',
  usage: [
    [
      '[--sign-up] [--no-migration] [--force | --skip] [--dry-run]',
      'Write sign-in, sign-out and password change with optional sign-up',
    ],
  ],
  requires: databasePackage,
  read(args) {
    const options = fixedModelOptions(args, 'auth')

    if (options === undefined) return undefined

    return async (root) => {
      const { generateAuthFiles } = await import('../generators/index.js')
      await generateAuthFiles(root, options)
    }
  },
}
