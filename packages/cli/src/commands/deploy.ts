import { type Command } from './command.js'

export const deploy: Command = {
  name: 'deploy',
  usage: [
    [
      '[--create-resources] [--secrets-file <file>]',
      'Migrate and publish the production Worker',
    ],
  ],
  read(args) {
    let createResources = false
    let secretsFile: string | undefined

    for (let index = 0; index < args.length; index += 1) {
      const flag = args[index]

      if (flag === '--create-resources' && !createResources) {
        createResources = true
        continue
      }

      if (flag !== '--secrets-file' || secretsFile !== undefined)
        return undefined

      secretsFile = args[++index]

      if (!secretsFile || secretsFile.startsWith('-')) return undefined
    }

    return async (root) => {
      const { deploy } = await import('../deploy/index.js')
      await deploy(root, { createResources, secretsFile })
    }
  },
}
