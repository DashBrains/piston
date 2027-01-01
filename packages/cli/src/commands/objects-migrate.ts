import {
  databasePackage,
  jobsPackage,
  objectsPackage,
} from '../application-packages.js'
import { type Command } from './command.js'

export const objectsMigrate: Command = {
  name: 'objects migrate',
  usage: [['<Class> <environment>', 'Queue migrations for registered objects']],
  requires: [databasePackage, jobsPackage, objectsPackage],
  read(args) {
    const [className, environment] = args

    if (args.length !== 2 || !className || !environment) return undefined
    if (className.startsWith('-') || environment.startsWith('-'))
      return undefined

    return async (root) => {
      const { migrateObjects } = await import('../deploy/migrate-objects.js')

      await migrateObjects(root, className, environment)
    }
  },
}
