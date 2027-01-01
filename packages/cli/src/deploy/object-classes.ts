import { cloudflareConfigFile } from '../worker-settings.js'
import { type BuildOutput } from './build-output.js'
import { type LiveWorker } from './live-worker.js'

const transitions = ['renamed', 'deleted', 'transferred']

export function liveObjectClasses(live: LiveWorker | undefined): string[] {
  return Object.entries(live?.exports ?? {})
    .filter(
      ([, { type, state }]) =>
        type === 'durable-object' && !transitions.includes(state ?? ''),
    )
    .map(([name]) => name)
}

export function missingClassTransitions(
  { worker }: BuildOutput,
  live: LiveWorker | undefined,
): string[] {
  const missing: string[] = []

  for (const name of liveObjectClasses(live)) {
    const next = worker.exports?.[name]

    if (next?.type === 'durable-object') continue

    missing.push(
      [
        `The deployed Worker has the Durable Object class ${name}. Add its transition to worker.exports in ${cloudflareConfigFile}.`,
        `To keep its data when renaming it, add ${JSON.stringify(name)}: { type: 'durable-object', state: 'renamed', renamedTo: 'NewClassName' }.`,
        `Marking it as deleted erases the data of every ${name} object.`,
      ].join('\n'),
    )
  }

  return missing
}
