import { useState, type ReactElement } from 'react'
import { features, scaffold, deployment } from './samples'

export type HighlightedSamples = Readonly<Record<string, string>>

function SampleCode({
  html,
  label,
}: {
  html: string
  label: string
}): ReactElement {
  return (
    <div
      className="sample-code"
      role="region"
      aria-label={label}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard users need to scroll long code lines.
      tabIndex={0}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}

function Terminal({
  command,
  output = [],
  label,
}: {
  command: string
  output?: readonly string[]
  label: string
}): ReactElement {
  return (
    <div className="sample-code" role="region" aria-label={label}>
      <pre>
        <code>
          <span className="terminal-prompt">$ </span>
          {[command, ...output].join('\n')}
        </code>
      </pre>
    </div>
  )
}

export function GeneratedFiles({
  highlighted,
}: {
  highlighted: HighlightedSamples
}): ReactElement {
  const [active, setActive] = useState(2)
  const file = scaffold.files[active]

  return (
    <section className="site-wrap home-section scaffold">
      <div className="scaffold-heading">
        <h2>{scaffold.heading}</h2>
        <p>{scaffold.description}</p>
      </div>
      <div className="scaffold-demo">
        <div className="scaffold-files">
          <Terminal
            command={scaffold.command}
            label="Planned scaffold command"
          />
          <div role="group" aria-label="Generated files">
            {scaffold.files.map(({ id }, index) => (
              <button
                key={id}
                type="button"
                aria-pressed={active === index}
                onClick={() => setActive(index)}
              >
                <span>create</span> <span>{id}</span>
              </button>
            ))}
          </div>
        </div>
        <SampleCode html={highlighted[file.id]} label={file.id} />
      </div>
      <div
        className="scaffold-preview"
        role="group"
        aria-label="Example generated page"
      >
        <div className="scaffold-address">
          <code>{scaffold.preview.address}</code>
        </div>
        <div className="scaffold-preview-body">
          <div>
            <strong>{scaffold.preview.heading}</strong>
            <span>{scaffold.preview.action}</span>
          </div>
          {scaffold.preview.posts.map((post) => (
            <div key={post}>
              <span>{post}</span>
              <span>{scaffold.preview.edit}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

export function FeatureSamples({
  highlighted,
}: {
  highlighted: HighlightedSamples
}): ReactElement {
  const [active, setActive] = useState(0)
  const feature = features.items[active]

  return (
    <section className="feature-section">
      <div className="site-wrap home-section">
        <h2>{features.heading}</h2>
        <div className="feature-grid">
          <div
            className="feature-controls"
            role="group"
            aria-label="Framework features"
          >
            {features.items.map(
              ({ id, title, service, description }, index) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active === index}
                  onClick={() => setActive(index)}
                >
                  <span className="feature-label">
                    <strong>{title}</strong>
                    <span>{service}</span>
                  </span>
                  {active === index && <span>{description}</span>}
                </button>
              ),
            )}
          </div>
          <div className="feature-file">
            <div className="feature-path">{feature.id}</div>
            <SampleCode html={highlighted[feature.id]} label={feature.id} />
          </div>
        </div>
      </div>
    </section>
  )
}

export function DeploymentSample(): ReactElement {
  return (
    <section className="deploy-section">
      <div className="site-wrap deploy-grid">
        <div>
          <h2>{deployment.heading}</h2>
          <p>{deployment.description}</p>
        </div>
        <div className="deploy-terminal">
          <Terminal
            command={deployment.command}
            output={deployment.output}
            label="Planned deploy command and output"
          />
        </div>
      </div>
    </section>
  )
}
