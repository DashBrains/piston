import { type Context } from 'hono'

/**
 * The IPv4 address, or the /64 network of an IPv6 address. One visitor usually
 * controls a whole /64 and can send each request from another address in it.
 */
export function visitorNetwork(c: Context): string {
  const address = c.req.header('cf-connecting-ip') ?? 'local'

  if (!address.includes(':')) return address

  const [start = '', end = ''] = address.split('::')
  const first = start.split(':')
  const last = end.split(':')

  // "::" stands for the groups of zeros that are left out.
  while (first.length + last.length < 8) first.push('0')

  return `${[...first, ...last].slice(0, 4).join(':')}::/64`
}
