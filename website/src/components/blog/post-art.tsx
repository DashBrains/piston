import { Link } from '@tanstack/react-router'
import { type ReactElement } from 'react'

const strokes = [
  { name: 'Intake', location: 'config/routes.ts' },
  { name: 'Compression', location: 'application_controller.ts' },
  { name: 'Power', location: 'app/controllers' },
  { name: 'Exhaust', location: 'app/views' },
] as const

export function RequestCycle(): ReactElement {
  return (
    <ul className="post-cycle" aria-label="The four strokes of a request">
      {strokes.map(({ name, location }) => (
        <li key={name}>
          <img
            src={`/art/stroke-${name.toLowerCase()}.svg`}
            width="104"
            height="104"
            alt=""
          />
          <strong>{name}</strong>
          <span>{location}</span>
        </li>
      ))}
    </ul>
  )
}

export function ReadNext({
  page,
  children,
}: {
  page: string
  children: string
}): ReactElement {
  return (
    <Link className="post-read-next" to="/docs/$" params={{ _splat: page }}>
      <span>Read next in the docs</span>
      <strong>{children}</strong>
    </Link>
  )
}
