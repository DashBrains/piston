import { exports } from 'cloudflare:workers'

export const browser = { accept: 'text/html' }

export function request(path: string, init?: RequestInit): Promise<Response> {
  return exports.default.fetch(`https://app.test${path}`, init)
}
