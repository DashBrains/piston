import { type ReactElement } from 'react'

export function Logo(): ReactElement {
  return (
    <span className="inline-flex items-center gap-2.5">
      <svg viewBox="0 0 20 26" className="h-5 w-auto" aria-hidden="true">
        <path
          fill="currentColor"
          d="M0 0h20v3.5H0zM0 5.5h20v2H0zM0 9.5h20v3H0zM8 12.5h4V19H8z"
        />
        <circle
          cx="10"
          cy="22"
          r="3"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        />
      </svg>
      <span className="text-base font-bold [font-stretch:115%]">Piston</span>
    </span>
  )
}
