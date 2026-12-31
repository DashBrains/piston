import { type Json } from './json.js'
import { type JobObject } from './message.js'

/** Runs a job in the object with this name. */
type ObjectRunner = (name: string, job: string, args: Json) => Promise<void>

/** How jobs find and reach Durable Objects. The objects package supplies it. */
export interface JobObjects {
  /** The object whose request or job is running now. */
  current(): JobObject | undefined
  /** Returns undefined when this Worker exports no such class. */
  runnerFor(className: string): ObjectRunner | undefined
}

let objects: JobObjects | undefined

/** Connects the application's Durable Objects when the Worker loads. */
export function connectJobObjects(next: JobObjects): void {
  objects = next
}

export function currentJobObject(): JobObject | undefined {
  return objects?.current()
}

export function objectRunner(className: string): ObjectRunner {
  const runner = objects?.runnerFor(className)

  if (runner === undefined) {
    throw new Error(`No Durable Object class named ${className} is loaded.`)
  }

  return runner
}
