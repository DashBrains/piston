import { expect, test } from 'vitest'
import { modelFactory } from '../../src/generators/factory.js'
import { parseFields } from '../../src/generators/fields.js'
import { modelTest } from '../../src/generators/model-test.js'
import { generatorName } from '../../src/generators/names.js'

function factoryFor(name: string, ...args: string[]): string {
  return modelFactory(generatorName(name, 'model'), parseFields(args, 'model'))
    .content
}

test('generates parent factories for required references and omits optional ones', () => {
  expect(
    factoryFor(
      'Comment',
      'body:string:required',
      'post:references=BlogPost:required',
      'editor:references=User',
    ),
  ).toBe(
    [
      'export const CommentFactory = factory(Comment, async ({ index, values }) => ({',
      '  body: `Comment ${index}`,',
      '  postId: values.postId ?? (await BlogPostFactory.create()).id,',
      '}))',
      '',
    ].join('\n'),
  )
})

test('generates two references to the same parent without index when unused', () => {
  expect(
    factoryFor(
      'Review',
      'author:references=User:required',
      'reviewer:references=User:required',
    ),
  ).toBe(
    [
      'export const ReviewFactory = factory(Review, async ({ values }) => ({',
      '  authorId: values.authorId ?? (await UserFactory.create()).id,',
      '  reviewerId: values.reviewerId ?? (await UserFactory.create()).id,',
      '}))',
      '',
    ].join('\n'),
  )
})

test('varies constrained strings, unique numbers, dates and booleans by index', () => {
  expect(
    factoryFor(
      'Metric',
      'short:string:unique:max=3',
      'tiny:string:unique:max=1',
      'fixed:string:unique:min=4:max=4',
      'padded:string:min=20',
      'empty_opt:string:unique:max=0',
      'empty_req:string:required:unique:max=0',
      'zero_base:integer:unique:min=0:max=2',
      'neg_range:integer:unique:min=-2:max=0',
      'upper_only:integer:unique:max=2',
      'small_opt:integer:unique:min=0:max=1',
      'unit_float:float:unique:min=0:max=1',
      'neg_float:float:unique:min=-1:max=0',
      'low_float:float:unique:min=10.5',
      'high_float:float:unique:max=0',
      'recorded_at:datetime:unique',
      'opt_flag:boolean:unique',
      'req_flag:boolean:required:unique',
    ),
  ).toBe(
    [
      'export const MetricFactory = factory(Metric, ({ index }) => ({',
      '  short: String(index),',
      '  tiny: String((index - 1) % 10),',
      "  fixed: String(index).padStart(4, '0'),",
      "  padded: `Metric ${index}`.padEnd(20, 'x'),",
      "  emptyReq: '',",
      '  zeroBase: (index - 1) % 3,',
      '  negRange: -2 + ((index - 1) % 3),',
      '  upperOnly: 2 - index,',
      '  unitFloat: 1 / (index + 1),',
      '  negFloat: -1 + 1 / (index + 1),',
      '  lowFloat: 10.5 + index,',
      '  highFloat: 0 - index,',
      '  recordedAt: new Date(Date.UTC(2026, 0, index)),',
      '  reqFlag: index % 2 === 1,',
      '}))',
      '',
    ].join('\n'),
  )
})

test('modelTest uses the factory and has no test.todo for required references', () => {
  const content = modelTest(
    'Comment',
    parseFields(
      [
        'body:string:required',
        'post:references=BlogPost:required',
        'editor:references=User',
      ],
      'model',
    ),
  )

  expect(content).toBe(
    [
      "import { expect, test } from 'vitest'",
      '',
      "test('Comment stores its fields', async () => {",
      '  const values = {',
      "    body: 'Sample body',",
      '    postId: (await BlogPostFactory.create()).id,',
      '    editorId: null,',
      '  }',
      '',
      '  const record = await CommentFactory.create(values)',
      '  const found = await Comment.find(record.id)',
      '',
      '  expect(found).toMatchObject(values)',
      '})',
      '',
      "test('rejects a record without a required field', async () => {",
      '  await expect(',
      '    // @ts-expect-error This test clears a required field.',
      '    CommentFactory.create({ body: null }),',
      '  ).rejects.toThrow(RecordInvalid)',
      '})',
      '',
    ].join('\n'),
  )
})
