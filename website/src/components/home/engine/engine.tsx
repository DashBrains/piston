import { type ReactElement } from 'react'
import { hero, strokes } from '../samples'
import { getTimingTransform } from './draw'
import engineSvg from './engine.svg?raw'
import { initialMotion, useEngine } from './use-engine'
import { DesignLink } from '@/components/site/chrome'

const engineMarkup = { __html: engineSvg }

const initialTiming = strokes.map((_, index) => ({
  transform: getTimingTransform(initialMotion.angle, index),
}))

export function EngineHero(): ReactElement {
  const {
    engine,
    timing,
    running,
    stroke,
    status,
    sendRequest,
    selectStroke,
    toggleRunning,
  } = useEngine()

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
          <div ref={engine} className="home-engine">
            <div
              className="engine-art"
              dangerouslySetInnerHTML={engineMarkup}
            />
            <div className="engine-controls">
              <button
                type="button"
                className="site-button site-button-orange"
                onClick={sendRequest}
              >
                Send a request
              </button>
              <button
                type="button"
                className="engine-toggle"
                onClick={toggleRunning}
              >
                <svg viewBox="0 0 12 12" aria-hidden="true">
                  <path
                    d={running ? 'M1 0h4v12H1zM7 0h4v12H7z' : 'M1 0l11 6-11 6z'}
                  />
                </svg>
                {running ? 'Pause engine' : 'Start engine'}
              </button>
            </div>
            <span className="sr-only" role="status">
              {status}
            </span>
          </div>
        </div>
      </section>
      <div className="site-wrap strokes-wrap">
        <div
          ref={timing}
          className="strokes"
          role="group"
          aria-label="Request strokes"
        >
          {strokes.map(({ title, description, code }, index) => (
            <button
              key={title}
              type="button"
              aria-pressed={stroke === index}
              onClick={() => selectStroke(index)}
            >
              <span
                aria-hidden="true"
                className="stroke-timing"
                style={initialTiming[index]}
              />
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
