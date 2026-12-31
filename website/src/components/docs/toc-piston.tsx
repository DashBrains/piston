import { useActiveAnchor } from 'fumadocs-core/toc'
import { useEffect, useRef, type ReactElement } from 'react'

/** Marks the current section in the contents list with a piston in a cylinder. */
export function TocPiston(): ReactElement {
  const active = useActiveAnchor()
  const cylinder = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const strip = cylinder.current

    const list =
      strip?.parentElement?.querySelector<HTMLElement>('a')?.parentElement

    if (!strip || !list) return

    const place = (): void => {
      const link =
        [...list.querySelectorAll('a')].find(
          (item) => item.getAttribute('href') === active,
        ) ?? list.querySelector('a')

      if (!link) return

      const listTop = list.getBoundingClientRect().top - 6
      const { top, height } = link.getBoundingClientRect()
      const frameTop = strip.parentElement?.getBoundingClientRect().top ?? 0
      strip.style.top = `${listTop - frameTop}px`
      strip.style.height = `${list.clientHeight + 12}px`
      strip.style.setProperty('--head', `${top - listTop + height / 2}px`)
    }

    const observer = new ResizeObserver(place)
    observer.observe(list)

    return () => observer.disconnect()
  }, [active])

  return (
    <div ref={cylinder} className="toc-piston" aria-hidden="true">
      <div className="toc-piston-head" />
    </div>
  )
}
