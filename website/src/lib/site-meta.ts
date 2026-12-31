import { type DetailedHTMLProps, type MetaHTMLAttributes } from 'react'
import { appName } from './shared'

type MetaTag = DetailedHTMLProps<
  MetaHTMLAttributes<HTMLMetaElement>,
  HTMLMetaElement
>

export const siteDescription =
  'PistonJS is a planned Rails-style framework for Cloudflare Workers, built on Hono.'

const imageAlt =
  'PistonJS. Build the whole app. Ship it to Workers. A cutaway engine on a red background.'

export function siteMeta(
  title: string,
  description = siteDescription,
): MetaTag[] {
  return [
    { title },
    { name: 'description', content: description },
    { property: 'og:title', content: title },
    { property: 'og:description', content: description },
    { property: 'og:site_name', content: appName },
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: description },
    ...imageMeta(),
  ]
}

// Link previews ignore a relative image address, so a build that does not know
// its own address leaves the image out.
function imageMeta(): MetaTag[] {
  const origin = import.meta.env.VITE_SITE_URL

  if (!origin) return [{ name: 'twitter:card', content: 'summary' }]

  const image = new URL('/brand/social-card.png', origin).href

  return [
    { property: 'og:image', content: image },
    { property: 'og:image:width', content: '1200' },
    { property: 'og:image:height', content: '630' },
    { property: 'og:image:alt', content: imageAlt },
    { name: 'twitter:card', content: 'summary_large_image' },
    { name: 'twitter:image', content: image },
    { name: 'twitter:image:alt', content: imageAlt },
  ]
}
