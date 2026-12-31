import { env } from 'cloudflare:workers'

export const { DB: d1 } = env as { DB: D1Database }
