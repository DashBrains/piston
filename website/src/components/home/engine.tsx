import { useEffect, useRef, useState, type ReactElement } from 'react'
import { hero, strokes } from './samples'
import engineSvg from './engine.svg?raw'
import { DesignLink } from '@/components/site/chrome'

const engineMarkup = { __html: engineSvg }
const initialAngle = 432
const strokeLength = 180
const cycleLength = strokes.length * strokeLength

function getStroke(angle: number): number {
  return Math.floor((angle % cycleLength) / strokeLength)
}

function drawEngine(engine: HTMLElement, angle: number): void {
  const stroke = getStroke(angle)
  const radians = (angle * Math.PI) / 180
  const horizontal = 60 * Math.sin(radians)
  const crankY = 440 - 60 * Math.cos(radians)
  const pin = crankY - Math.sqrt(170 ** 2 - horizontal ** 2)
  const pistonY = pin - 27
  const rodAngle = (-Math.atan2(horizontal, crankY - pin) * 180) / Math.PI
  const lift = 14 * Math.abs(Math.sin(radians))
  const powerProgress = (angle % strokeLength) / strokeLength

  const heat =
    stroke === 2 ? Math.max(0.12, (1 - powerProgress) ** 0.7 * 0.95) : 0.12

  function set(part: string, attribute: string, value: string | number): void {
    engine
      .querySelector(`[data-part="${part}"]`)
      ?.setAttribute(attribute, String(value))
  }

  set('crank', 'transform', `rotate(${angle} 210 440)`)
  set('piston', 'transform', `translate(0 ${pistonY})`)
  set('rod', 'transform', `translate(210 ${pin}) rotate(${rodAngle})`)
  set('chamber', 'height', Math.max(0, pistonY - 189))
  set('chamber', 'opacity', [0.12, 0.35, 1, 0.3][stroke])
  set('crown', 'opacity', 0.35 + heat * 0.6)
  set('glow', 'opacity', heat)
  set('intake-port', 'fill', stroke === 0 ? '#ffb877' : '#260b0d')
  set('exhaust-port', 'fill', stroke === 3 ? '#ffb877' : '#260b0d')
  set('intake-valve', 'transform', `translate(0 ${stroke === 0 ? lift : 0})`)
  set('exhaust-valve', 'transform', `translate(0 ${stroke === 3 ? lift : 0})`)
}

export function EngineHero(): ReactElement {
  const engine = useRef<HTMLDivElement>(null)
  const angle = useRef(initialAngle)
  const frame = useRef(0)
  const currentStroke = useRef(getStroke(initialAngle))
  const [stroke, setStroke] = useState(() => getStroke(initialAngle))
  const [status, setStatus] = useState('')

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  function animate(
    from: number,
    to: number,
    duration: number,
    complete?: () => void,
  ): void {
    cancelAnimationFrame(frame.current)

    function update(next: number): void {
      angle.current = next

      if (engine.current) drawEngine(engine.current, next)

      const nextStroke = getStroke(next)

      if (currentStroke.current === nextStroke) return

      currentStroke.current = nextStroke
      setStroke(nextStroke)
    }

    const preference = matchMedia('(prefers-reduced-motion: reduce)')

    if (preference.matches) {
      update(to)
      frame.current = requestAnimationFrame(() => complete?.())

      return
    }

    update(from)
    let start: number | undefined

    function tick(now: number): void {
      start ??= now

      const progress = preference.matches
        ? 1
        : Math.min(1, (now - start) / duration)

      const eased =
        progress < 0.5 ? 2 * progress ** 2 : 1 - (-2 * progress + 2) ** 2 / 2

      update(from + (to - from) * eased)

      if (progress < 1) {
        frame.current = requestAnimationFrame(tick)

        return
      }

      complete?.()
    }

    frame.current = requestAnimationFrame(tick)
  }

  function sendRequest(): void {
    setStatus('')
    animate(0, cycleLength - 0.01, 3600, () => setStatus('Request completed.'))
  }

  function selectStroke(index: number): void {
    setStatus('')
    const from = angle.current % cycleLength
    const target = index * strokeLength + 72
    const to = target < from ? target + cycleLength : target
    animate(from, to, 750)
  }

  return (
    <>
      <section className="site-red home-hero" aria-labelledby="home-heading">
        <div className="site-wrap home-hero-inner">
          <div className="home-hero-copy">
            <h1 id="home-heading">{hero.heading}</h1>
            <p>{hero.description}</p>
            <DesignLink className="site-button" />
            <p className="home-design-note">{hero.designNote}</p>
          </div>
          <div className="home-engine">
            <div
              ref={engine}
              className="engine-art"
              dangerouslySetInnerHTML={engineMarkup}
            />
            <button
              type="button"
              className="site-button site-button-orange"
              onClick={sendRequest}
            >
              Send a request
            </button>
            <span className="sr-only" role="status">
              {status}
            </span>
          </div>
        </div>
      </section>
      <div className="site-wrap strokes-wrap">
        <div className="strokes" role="group" aria-label="Request strokes">
          {strokes.map(({ title, description, code }, index) => (
            <button
              key={title}
              type="button"
              aria-pressed={stroke === index}
              onClick={() => selectStroke(index)}
            >
              <strong>{title}</strong>
              <span>{description}</span>
              <code>{code}</code>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
