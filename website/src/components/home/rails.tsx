import { Link } from '@tanstack/react-router'
import { type ReactElement } from 'react'
import { rails } from './samples'
import { railsSlug } from '@/lib/shared'

export function RailsComparison(): ReactElement {
  return (
    <section className="site-wrap home-section rails-grid">
      <div>
        <h2>{rails.heading}</h2>
        <p>{rails.description}</p>
        <Link className="site-link" to="/docs/$" params={{ _splat: railsSlug }}>
          Read the guide for Rails developers
        </Link>
      </div>
      <table aria-label="Rails and Piston equivalents">
        <thead>
          <tr>
            <th scope="col">In Rails</th>
            <th scope="col">In Piston</th>
            <th scope="col">Runs on</th>
          </tr>
        </thead>
        <tbody>
          {rails.rows.map(([from, to, service]) => (
            <tr key={from}>
              <th scope="row">{from}</th>
              <td>{to}</td>
              <td>{service}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
