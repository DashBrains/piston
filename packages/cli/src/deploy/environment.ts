export const productionEnvironment = 'production'

const environmentPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/

// Vite and Piston give these modes a meaning of their own.
const reservedEnvironments = ['development', 'test', 'local']

/** An environment is a Vite mode, and its name becomes part of Worker names. */
export function resolveEnvironment(name = productionEnvironment): string {
  if (!environmentPattern.test(name) || reservedEnvironments.includes(name)) {
    throw new Error(
      `${JSON.stringify(name)} cannot be the name of an environment. Use lowercase letters, digits and single hyphens, and not development, test or local.`,
    )
  }

  return name
}

export function deployCommand(environment: string): string {
  return environment === productionEnvironment
    ? 'piston deploy'
    : `piston deploy ${environment}`
}
