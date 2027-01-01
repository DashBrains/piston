import { expect, it } from 'vitest'
import { bucket } from '../src/index.js'

it('returns the R2 bucket of the Worker', async () => {
  await bucket().put('exports/june.csv', 'id,total')

  const file = await bucket().get('exports/june.csv')

  expect(await file?.text()).toBe('id,total')
})
