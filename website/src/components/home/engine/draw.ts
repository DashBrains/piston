import {
  cycleLength,
  getRequestStroke,
  getStroke,
  strokeLength,
  type EngineMotion,
} from './motion'

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/** Slides a line through the strokes. It leaves one as it enters the next. */
export function getTimingTransform(angle: number, stroke: number): string {
  const strokesTurned = (angle % cycleLength) / strokeLength
  const sinceStart = (strokesTurned - stroke + 4) % 4

  return `translateX(${(Math.min(sinceStart, 2) - 1) * 100}%)`
}

export function drawTiming(strokes: HTMLElement, angle: number): void {
  strokes
    .querySelectorAll<HTMLElement>('.stroke-timing')
    .forEach((line, stroke) => {
      line.style.transform = getTimingTransform(angle, stroke)
    })
}

export function drawEngine(engine: HTMLElement, motion: EngineMotion): void {
  const { angle } = motion
  const stroke = getStroke(angle)
  const progress = (angle % strokeLength) / strokeLength
  const strength = getRequestStroke(motion) === undefined ? 0.5 : 1

  function set(part: string, attribute: string, value: string | number): void {
    engine
      .querySelector(`[data-part="${part}"]`)
      ?.setAttribute(attribute, String(value))
  }

  function drawCrank(): void {
    const radians = (angle * Math.PI) / 180
    const horizontal = 60 * Math.sin(radians)
    const crankY = 440 - 60 * Math.cos(radians)
    const pin = crankY - Math.sqrt(170 ** 2 - horizontal ** 2)
    const pistonY = pin - 27
    const rodAngle = (-Math.atan2(horizontal, crankY - pin) * 180) / Math.PI

    set('crank', 'transform', `rotate(${angle % 360} 210 440)`)
    set('piston', 'transform', `translate(0 ${pistonY})`)
    set('rod', 'transform', `translate(210 ${pin}) rotate(${rodAngle})`)
    set('chamber', 'height', Math.max(0, pistonY - 189))
  }

  function drawCombustion(): void {
    const burning = stroke === 2

    const heat = burning
      ? Math.max(0.12, (1 - progress) ** 0.7 * 0.95 * strength)
      : 0.12

    const chamber = [
      0.12,
      0.12 + 0.23 * progress,
      0.3 + (0.2 + 0.5 * strength) * (1 - progress ** 3),
      0.3 - 0.18 * progress,
    ][stroke]

    const kick = burning ? 7 * strength * (1 - progress) ** 6 : 0

    set('chamber', 'opacity', chamber)
    set('crown', 'opacity', 0.35 + heat * 0.6)
    set('glow', 'opacity', heat)
    set('spark', 'opacity', burning ? clamp(1 - progress * 7) * strength : 0)
    set('body', 'transform', `translate(0 ${kick * Math.cos(progress * 45)})`)
  }

  function drawValve(side: 'intake' | 'exhaust', open: boolean): void {
    const lift = open ? Math.sin(progress * Math.PI) : 0
    const heat = Math.round(clamp(lift * 2) * 100)

    set(`${side}-valve`, 'transform', `translate(0 ${lift * 14})`)
    set(`${side}-port`, 'fill', `color-mix(in srgb, #ffb877 ${heat}%, #260b0d)`)
  }

  drawCrank()
  drawCombustion()
  drawValve('intake', stroke === 0)
  drawValve('exhaust', stroke === 3)
  drawMessages(motion, set)
}

/** Moves the request in through one port and the response out of the other. */
function drawMessages(
  { angle, requestStart }: EngineMotion,
  set: (part: string, attribute: string, value: string | number) => void,
): void {
  const turned = angle - requestStart
  const drawnIn = clamp(turned / strokeLength) ** 2
  const waiting = clamp(1 + turned / 240)
  const pushedOut = 1 - (1 - clamp((turned - 540) / 110)) ** 2
  const gone = clamp((turned - cycleLength) / 240)

  function place(part: string, x: number, inside: number, opacity: number) {
    const drop = clamp(inside * 3 - 2)

    set(
      part,
      'transform',
      `translate(${x} ${104 + drop * 40}) scale(${1 - inside * 0.75})`,
    )

    set(part, 'opacity', opacity)
  }

  place(
    'request',
    34 + drawnIn * 124 - (1 - waiting) * 40,
    drawnIn,
    turned < strokeLength ? waiting : 0,
  )

  place(
    'response',
    386 - (1 - pushedOut) * 124 + gone * 30,
    1 - pushedOut,
    turned > 540 ? 1 - gone : 0,
  )
}
