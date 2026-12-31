import { type Context } from 'hono'
import { type Controller } from '../controllers/index.js'
import { answerRescueFailure } from './answer-error.js'

export async function runRescue(
  c: Context,
  error: unknown,
  controller: () => Controller,
): Promise<Response> {
  let response: Response

  try {
    response = await controller().rescue(error)
  } catch (failure) {
    response = await answerRescueFailure(failure, c)
  }

  const headers = new Headers(response.headers)
  const vary = new Map<string, string>()

  for (const value of [
    c.res.headers.get('vary'),
    headers.get('vary'),
    'Accept',
  ]) {
    for (const field of value?.split(',') ?? []) {
      const name = field.trim()
      const key = name.toLowerCase()

      if (name !== '' && !vary.has(key)) vary.set(key, name)
    }
  }

  const variesOn = vary.has('*') ? '*' : [...vary.values()].join(', ')

  // Hono also applies the context headers when it finalizes the response.
  c.header('vary', variesOn)
  c.header('cache-control', undefined)
  headers.set('vary', variesOn)
  headers.delete('cache-control')

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}
