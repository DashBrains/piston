import { type Command } from './command.js'

export const deploy: Command = {
  name: 'deploy',
  usage: [
    [
      '[environment] [--create-resources] [--secrets-file <file>] [--allow-destructive]',
      'Migrate and publish the Worker, for production by default',
    ],
  ],
  read(args) {
    let environment: string | undefined
    let allowDestructive = false
    let createResources = false
    let secretsFile: string | undefined

    for (let index = 0; index < args.length; index += 1) {
      const flag = args[index]

      if (flag === '--allow-destructive' && !allowDestructive) {
        allowDestructive = true
        continue
      }

      if (flag === '--create-resources' && !createResources) {
        createResources = true
        continue
      }

      if (flag === '--secrets-file' && secretsFile === undefined) {
        secretsFile = args[++index]

        if (!secretsFile || secretsFile.startsWith('-')) return undefined

        continue
      }

      if (flag?.startsWith('-') || environment !== undefined) return undefined

      environment = flag
    }

    return async (root) => {
      const { deploy } = await import('../deploy/index.js')

      await deploy(root, {
        environment,
        allowDestructive,
        createResources,
        secretsFile,
      })
    }
  },
}
