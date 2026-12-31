import { Link } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { conventionsSlug, railsSlug, repositoryUrl } from '@/lib/shared'

export function DesignLink({ className }: { className: string }): ReactElement {
  return (
    <Link
      to="/docs/$"
      params={{ _splat: conventionsSlug }}
      className={className}
    >
      Read the design
    </Link>
  )
}

function SiteNav({ label }: { label: string }): ReactElement {
  return (
    <nav aria-label={label} className="site-nav">
      <Link to="/docs/$" params={{ _splat: '' }}>
        Docs
      </Link>
      <Link to="/features">Features</Link>
      <Link to="/blog">Blog</Link>
      <Link to="/docs/$" params={{ _splat: railsSlug }}>
        Coming from Rails
      </Link>
      <a href={repositoryUrl}>GitHub</a>
    </nav>
  )
}

export function SiteHeader(): ReactElement {
  return (
    <header className="site-header site-masthead">
      <a className="site-skip" href="#main-content">
        Skip to content
      </a>
      <div className="site-wrap site-header-row">
        <Link to="/" aria-label="PistonJS home">
          <img
            src="/brand/piston-logo-white.svg"
            alt=""
            width="207"
            height="38"
          />
        </Link>
        <SiteNav label="Main" />
      </div>
    </header>
  )
}

export function SiteFooter(): ReactElement {
  return (
    <footer className="site-footer">
      <img
        className="footer-piston"
        src="/art/footer-piston.svg"
        width="467"
        height="560"
        alt=""
      />
      <div className="site-wrap site-footer-inner">
        <div>
          <h2>Turn it over.</h2>
          <DesignLink className="site-button site-button-orange" />
        </div>
        <div className="site-footer-row">
          <Link to="/" aria-label="PistonJS home">
            <img
              src="/brand/piston-logo-color-on-dark.svg"
              alt=""
              width="196"
              height="36"
            />
          </Link>
          <SiteNav label="Footer" />
        </div>
      </div>
    </footer>
  )
}
