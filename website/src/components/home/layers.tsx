import { useState, type ReactElement } from 'react'
import { layers } from './samples'
import layersSvg from './layers.svg?raw'

const layersMarkup = { __html: layersSvg }

export function Layers(): ReactElement {
  const [active, setActive] = useState<number>()

  return (
    <section className="layer-section">
      <div className="site-wrap home-section layer-grid">
        <div
          className="layer-art"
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
