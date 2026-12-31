export type ScheduleTime =
  | { readonly kind: 'minutes' | 'hours'; readonly interval: number }
  | { readonly kind: 'day'; readonly at: string }
  | { readonly kind: 'cron'; readonly expression: string }

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9
type Hour = `${0 | 1}${Digit}` | `2${0 | 1 | 2 | 3}`
type Minute = `${0 | 1 | 2 | 3 | 4 | 5}${Digit}`
export type DailyTime = `${Hour}:${Minute}`

export function cronFor(time: ScheduleTime): string {
  switch (time.kind) {
    case 'minutes':
      return `${intervalField(time.interval, 60, 'minutes')} * * * *`
    case 'hours':
      return `0 ${intervalField(time.interval, 24, 'hours')} * * *`
    case 'day': {
      const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(time.at)

      if (match === null) {
        throw new Error(
          "Use a UTC time in 24-hour HH:MM form, such as every.day({ at: '06:00' }).",
        )
      }

      return `${Number(match[2])} ${Number(match[1])} * * *`
    }
    case 'cron': {
      const fields = time.expression.trim().split(/\s+/)
      const weekday = fields.at(4)

      if (fields.length !== 5 || weekday === undefined) {
        throw new Error(
          "Use five cron fields, such as every.cron('0 9 * * mon').",
        )
      }

      if (/(?:^|[,-])\d/.test(weekday)) {
        throw new Error(
          'Use names such as mon in the weekday field. Cloudflare counts Sunday as 1.',
        )
      }

      return time.expression
    }
  }
}

export function cronKey(cron: string): string {
  return cron.trim().split(/\s+/).join(' ').toUpperCase()
}

function intervalField(
  interval: number,
  period: number,
  unit: 'minutes' | 'hours',
): string {
  if (unit === 'minutes' && interval === 60) {
    throw new Error('Use every.hours(1) for an hourly job.')
  }

  if (!Number.isInteger(interval) || interval < 1 || period % interval !== 0) {
    const example = unit === 'minutes' ? 15 : 6

    throw new Error(
      `Use a positive whole number of ${unit} that divides ${period}, such as every.${unit}(${example}).`,
    )
  }

  if (interval === 1) return '*'
  if (interval === period) return '0'

  return `*/${interval}`
}
