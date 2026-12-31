import { type ReactElement } from 'react'

export function Logo(): ReactElement {
  return (
    <>
      <img
        className="dark:hidden"
        src="/brand/piston-logo-color.svg"
        alt="PistonJS"
        width="168"
        height="31"
      />
      <img
        className="hidden dark:block"
        src="/brand/piston-logo-color-on-dark.svg"
        alt="PistonJS"
        width="168"
        height="31"
      />
    </>
  )
}
