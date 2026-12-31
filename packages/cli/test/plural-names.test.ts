import { expect, test } from 'vitest'
import { pluralName } from '@pistonjs/core/names'
import { tableName } from '../../database/src/records/names.js'

const words =
  'alias analysis bonus box bus cache calorie campus category child church cookie crisis datum day dish equipment fish foot half hero index information knife leaf life man matrix medium money mouse movie news person pie police post potato quiz rice series sheep shelf species status tie tomato tooth virus wife wolf woman zombie'.split(
    ' ',
  )

// The two packages do not import each other, so each keeps its own list.
test.each(words)('%s has the same plural in routes and tables', (word) => {
  expect(pluralName(word)).toBe(tableName(word))
})
