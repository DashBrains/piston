import { type Json, jsonRoundTrip } from '../json.js'
import { maxDelaySeconds } from '../message.js'

export type LoadedClasses = Readonly<Record<string, unknown>>

export function jsonBody(body: unknown): Json {
  const encoded = jsonRoundTrip(body)

  return encoded === undefined ? null : JSON.parse(encoded)
}

export function retryDelay(attempt: number, random: () => number): number {
  const seconds = attempt ** 4 + 2

  return Math.min(maxDelaySeconds, Math.floor(seconds * (1 + 0.15 * random())))
}

export function asError(error: unknown): Error {
  if (error instanceof Error) return error

  return new Error(
    typeof error === 'string' ? error : 'The job threw a non-Error value.',
  )
}

export function logFailure(
  job: string,
  attempt: number,
  action: string,
  error: Error,
): void {
  // eslint-disable-next-line no-console -- Report job failures to the Worker log.
  console.error(`Job ${job}, attempt ${attempt}: ${action}.`, error)
}
