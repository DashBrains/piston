import { useEffect, useRef, useState, type RefObject } from 'react'
import { drawEngine, drawTiming } from './draw'
import {
  advance,
  createMotion,
  getRequestStroke,
  holdStroke,
  isMoving,
  queueRequest,
  settle,
  type EngineMotion,
} from './motion'

const longestStep = 0.05

export const initialMotion: Readonly<EngineMotion> = createMotion()

interface EngineControls {
  engine: RefObject<HTMLDivElement | null>
  timing: RefObject<HTMLDivElement | null>
  running: boolean
  stroke: number | undefined
  status: string
  sendRequest: () => void
  selectStroke: (stroke: number) => void
  toggleRunning: () => void
}

export function useEngine(): EngineControls {
  const engine = useRef<HTMLDivElement>(null)
  const timing = useRef<HTMLDivElement>(null)
  const motion = useRef(createMotion())
  const wake = useRef<() => void>(undefined)
  const [running, setRunning] = useState(initialMotion.running)
  const [stroke, setStroke] = useState(getRequestStroke(initialMotion))
  const [status, setStatus] = useState('')

  useEffect(() => {
    const art = engine.current
    const strokes = timing.current

    if (!art || !strokes) return

    const current = motion.current
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    const onScreen = new Set<Element>()
    let frame = 0
    let previous: number | undefined

    const turn = (now: number): void => {
      const seconds = Math.min((now - (previous ?? now)) / 1000, longestStep)
      const sending = current.goal?.stop === false

      if (reduced.matches) settle(current)
      else advance(current, seconds)

      drawEngine(art, current)
      drawTiming(strokes, current.angle)
      setRunning(current.running)
      setStroke(getRequestStroke(current))

      if (sending && !current.goal) setStatus('Request completed.')

      previous = now
      frame = 0
      wakeEngine()
    }

    const wakeEngine = (): void => {
      if (frame) return

      if (isMoving(current) && onScreen.size > 0)
        frame = requestAnimationFrame(turn)
      else previous = undefined
    }

    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        if (isIntersecting) onScreen.add(target)
        else onScreen.delete(target)
      }

      wakeEngine()
    })

    observer.observe(art)
    observer.observe(strokes)
    wake.current = wakeEngine

    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [])

  function change(update: (current: EngineMotion) => void): void {
    update(motion.current)
    setRunning(motion.current.running)
    setStatus('')
    wake.current?.()
  }

  return {
    engine,
    timing,
    running,
    stroke,
    status,
    sendRequest: () => change(queueRequest),
    selectStroke: (index) => change((current) => holdStroke(current, index)),
    toggleRunning: () =>
      change((current) => {
        current.running = !current.running
        current.goal = undefined
      }),
  }
}
