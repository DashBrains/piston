export function logError(error: unknown): void {
  // eslint-disable-next-line no-console -- Report unexpected failures to the Worker log.
  console.error(error)
}
