export const strokeLength = 180
export const cycleLength = 4 * strokeLength

/** Crank speed for each stroke, in degrees per second. */
const idleSpeeds = [190, 120, 330, 210]
const requestSpeeds = [330, 230, 600, 400]
const revSpeed = 1000

export interface EngineMotion {
  angle: number
  speed: number
  /** Keeps idling when it has nothing else to do. */
  running: boolean
  /** The crank angle at which the latest request enters the intake. */
  requestStart: number
  /** The crank angle to reach next, and whether to stop there. */
  goal?: { angle: number; stop: boolean } | undefined
}

/** The engine is drawn partway through the power stroke of a first request. */
export function createMotion(): EngineMotion {
  return { angle: 432, speed: 0, running: true, requestStart: 0 }
}

export function getStroke(angle: number): number {
  return Math.floor((angle % cycleLength) / strokeLength)
}

/** The stroke the request is in, or undefined before and after it. */
export function getRequestStroke({
  angle,
  requestStart,
}: EngineMotion): number | undefined {
  const progress = angle - requestStart

  return progress >= 0 && progress < cycleLength
    ? getStroke(progress)
    : undefined
}

export function isMoving({ running, speed, goal }: EngineMotion): boolean {
  return running || speed > 0 || goal !== undefined
}

/** Sends a request in at the next intake stroke. */
export function queueRequest(motion: EngineMotion): void {
  motion.requestStart = Math.ceil(motion.angle / cycleLength) * cycleLength
  motion.goal = { angle: motion.requestStart + cycleLength, stop: false }
}

/** Turns the crank forward to a stroke and stops there. */
export function holdStroke(motion: EngineMotion, stroke: number): void {
  const cycleStart = motion.angle - (motion.angle % cycleLength)
  const target = cycleStart + stroke * strokeLength + 72
  const angle = target < motion.angle ? target + cycleLength : target

  motion.running = false
  motion.requestStart = angle - (angle % cycleLength)
  motion.goal = { angle, stop: true }
}

function getTargetSpeed(motion: EngineMotion): number {
  const { angle, requestStart, running, goal } = motion

  if (goal?.stop || angle < requestStart) return revSpeed

  const requestStroke = getRequestStroke(motion)

  if (requestStroke !== undefined && (running || goal))
    return requestSpeeds[requestStroke]

  return running ? idleSpeeds[getStroke(angle)] : 0
}

/** The highest speed that still lets the flywheel slow down in time. */
function getSpeedLimit({ angle, requestStart, goal }: EngineMotion): number {
  if (goal?.stop) return (goal.angle - angle) * 7
  if (angle < requestStart) return requestSpeeds[0] + (requestStart - angle) * 5

  return Infinity
}

/** How quickly the heavy flywheel follows a change of speed. */
function getResponse(speed: number, target: number): number {
  if (target === 0) return 5

  return target > speed ? 4.5 : 2.4
}

export function advance(motion: EngineMotion, seconds: number): void {
  const target = getTargetSpeed(motion)
  const response = getResponse(motion.speed, target)
  const change = (target - motion.speed) * (1 - Math.exp(-response * seconds))

  motion.speed = Math.min(motion.speed + change, getSpeedLimit(motion))
  motion.angle += motion.speed * seconds

  if (target === 0 && motion.speed < 4) motion.speed = 0
  if (motion.goal && motion.angle > motion.goal.angle - 0.5) reachGoal(motion)
}

/** Jumps to where the engine is heading, for visitors who reduce motion. */
export function settle(motion: EngineMotion): void {
  motion.running = false
  motion.speed = 0

  if (!motion.goal) return

  motion.angle = motion.goal.angle - (motion.goal.stop ? 0 : 0.01)
  motion.goal = undefined
}

function reachGoal(motion: EngineMotion): void {
  if (motion.goal?.stop) {
    motion.angle = motion.goal.angle
    motion.speed = 0
  }

  motion.goal = undefined
}
