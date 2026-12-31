import { useEffect, useRef, useState, type ReactElement } from 'react'
import { layers } from './samples'
import layersSvg from './layers.svg?raw'

const layersMarkup = { __html: layersSvg }

export function Layers(): ReactElement {
  const art = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<number>()
  const [stage, setStage] = useState<'together' | 'open'>()

  useEffect(() => {
    const stack = art.current

    // A stack the visitor can already see stays as it was drawn.
    if (!stack || stack.getBoundingClientRect().top < innerHeight) return

    setStage('together')

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return

        setStage('open')
        observer.disconnect()
      },
      { rootMargin: '0px 0px -55%' },
    )

    observer.observe(stack)

    return () => observer.disconnect()
  }, [])

  return (
    <section className="layer-section">
      <div className="site-wrap home-section layer-grid">
        <div
          ref={art}
          className="layer-art"
          data-stage={stage}
          data-active={active}
          dangerouslySetInnerHTML={layersMarkup}
        />
        <div className="layer-content">
          <h2>{layers.heading}</h2>
          <p>{layers.description}</p>
          <div
            className="layer-controls"
            role="group"
            aria-label="Application layers"
          >
            {layers.items.map(({ title, description, color }, index) => (
              <button
                key={title}
                type="button"
                aria-pressed={active === index}
                onClick={() => setActive(active === index ? undefined : index)}
              >
                <span
                  aria-hidden="true"
                  className="layer-swatch"
                  style={{ background: color }}
                />
                <span>
                  <strong>{title}</strong>
                  <span>{description}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  )
}
