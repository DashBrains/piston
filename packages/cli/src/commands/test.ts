import { type Command } from './command.js'

export const test: Command = {
  name: 'test',
  usage: [['[vitest arguments]', 'Run the application tests']],
  ownHelp: true,
  read(args) {
    return async (root) => {
      const { runTests } = await import('../vitest/run-tests.js')

      return runTests(root, args)
    }
  },
}
