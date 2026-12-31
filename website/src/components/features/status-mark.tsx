import { type ReactElement } from 'react'
import { type PageStatus } from '@/lib/feature-status'

/** How far down the cylinder the piston sits. Built is a full stroke. */
const pistonTop: Record<PageStatus, number | undefined> = {
  built: 3,
  'in progress': 7,
  'partly designed': 12,
  designed: 12,
  'not designed': undefined,
}

/** Shows a status as a piston in a cylinder, beside its written name. */
export function StatusMark({ status }: { status: PageStatus }): ReactElement {
  const top = pistonTop[status]

  return (
    <svg
      className="status-mark"
      data-status={status}
      viewBox="0 0 14 20"
      width="14"
      height="20"
      aria-hidden="true"
    >
      <path className="status-cylinder" d="M1 1v18M13 1v18" />
      {top !== undefined && (
        <>
          <rect x="3" y={top} width="8" height="5" rx="1" />
          <path className="status-rod" d={`M7 ${top + 5}V19`} />
        </>
      )}
    </svg>
  )
}
