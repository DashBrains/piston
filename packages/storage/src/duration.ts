export const millisecondsPerUnit = {
  second: 1_000,
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
} as const

type Unit = keyof typeof millisecondsPerUnit
export type Duration = `${bigint} ${Unit | `${Unit}s`}`

const durationPattern = /^(\d+) (second|minute|hour|day)s?$/

export function parseDuration(duration: Duration, label: string): number {
  const match =
    typeof duration === 'string' ? durationPattern.exec(duration) : null

  const unit = match?.[2] as Unit | undefined

  if (unit === undefined) {
    throw new TypeError(
      `${label} must be a whole number of seconds, minutes, hours or days.`,
    )
  }

  return Number(match?.[1]) * millisecondsPerUnit[unit]
}
