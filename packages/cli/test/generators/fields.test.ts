import { expect, test } from 'vitest'
import { parseFields } from '../../src/generators/fields.js'

test('normalizes names, references, falsy defaults and ISO times', () => {
  expect(
    parseFields(
      [
        'published_at:datetime:default=2026-01-01T12:30:00Z:hidden',
        'author:belongs_to=User:required',
        'views:integer:default=0',
        'live:boolean:default=false',
        'body:text:default=',
        'status:string:required:default=draft',
        'title',
      ],
      'model',
    ),
  ).toMatchObject([
    {
      name: 'publishedAt',
      defaultValue: new Date('2026-01-01T12:30:00Z'),
      hidden: true,
    },
    { name: 'author', inputName: 'authorId', parent: 'User', required: true },
    { name: 'views', defaultValue: 0 },
    { name: 'live', defaultValue: false },
    { name: 'body', defaultValue: '' },
    { name: 'status', required: true, defaultValue: 'draft' },
    { name: 'title', type: 'string' },
  ])
})

test.each([
  [
    'title:strin',
    'Use string, text, integer, float, boolean, datetime, references or belongs_to.',
  ],
  ['title:string:max=0', 'The maximum text length must be at least 1.'],
  ['body:text:max=0', 'The maximum text length must be at least 1.'],
  ['Title:string', 'camelCase or snake_case'],
  ['title::required', 'Unknown field type'],
  ['title:string:extra', 'Unknown modifier'],
  ['title:string:required:required', 'appears twice'],
  ['title:string:required=yes', 'Use required'],
  ['title:string:min', 'min=<value>'],
  ['title:string:min=2.5', 'safe base-10 integer'],
  ['title:string:max=-1', 'zero or greater'],
  ['rating:float:max=Infinity', 'finite decimal'],
  ['count:integer:default=0x10', 'safe base-10 integer'],
  ['count:integer:default=9007199254740992', 'safe base-10 integer'],
  ['count:integer:min=5:max=4', 'minimum must be at most the maximum'],
  ['title:string:max=1:default=Draft', 'default must satisfy'],
  ['title:string:required:default=', 'cannot have a blank default'],
  ['body:text:required:default=  ', 'cannot have a blank default'],
  ['flag:boolean:default=yes', 'true or false'],
  ['flag:boolean:min=0', 'do not accept min or max'],
  ['at:datetime:default=yesterday', 'valid date'],
  ['author:references:default=1', 'References do not accept'],
  ['created_at:datetime', 'reserved'],
  ['to_json:string', 'reserved'],
])('identifies the invalid argument %s', (field, message) => {
  expect(() => parseFields([field], 'model')).toThrow(JSON.stringify(field))
  expect(() => parseFields([field], 'model')).toThrow(message)
})

test.each(['author:references', 'name:string:unique', 'status:string:hidden'])(
  'rejects model-only fields on forms (%s)',
  (field) => {
    expect(() => parseFields([field], 'form')).toThrow(JSON.stringify(field))
  },
)

test('rejects references and model-only modifiers on jobs', () => {
  expect(() => parseFields(['feed:references'], 'job')).toThrow(
    "Pass the record's id instead, as in feedId:integer.",
  )

  expect(() => parseFields(['feed:belongs_to=Feed'], 'job')).toThrow(
    'feedId:integer',
  )

  expect(() => parseFields(['name:string:unique'], 'job')).toThrow(
    'Jobs do not accept the unique modifier.',
  )

  expect(() => parseFields(['secret:string:hidden'], 'job')).toThrow(
    'Jobs do not accept the hidden modifier.',
  )

  expect(() => parseFields(['toString:string'], 'job')).toThrow('reserved')

  expect(
    parseFields(['id:integer', 'created_at:datetime'], 'job'),
  ).toMatchObject([
    { name: 'id', type: 'integer' },
    { name: 'createdAt', type: 'datetime' },
  ])
})

test('rejects references and model-only modifiers on channels', () => {
  expect(() => parseFields(['room:references'], 'channel')).toThrow(
    "Pass the record's id instead, as in roomId:integer.",
  )

  expect(() => parseFields(['room:belongs_to=Room'], 'channel')).toThrow(
    'roomId:integer',
  )

  expect(() => parseFields(['slug:string:unique'], 'channel')).toThrow(
    'Channels do not accept the unique modifier.',
  )

  expect(() => parseFields(['secret:string:hidden'], 'channel')).toThrow(
    'Channels do not accept the hidden modifier.',
  )

  expect(() => parseFields(['toString:string'], 'channel')).toThrow('reserved')

  expect(
    parseFields(['id:integer', 'sent_at:datetime'], 'channel'),
  ).toMatchObject([
    { name: 'id', type: 'integer' },
    { name: 'sentAt', type: 'datetime' },
  ])
})

test.each([
  ['author:references', 'author_id:integer'],
  ['author_id:integer', 'author:references'],
  ['post_title', 'postTitle'],
  ['profileURL', 'profile_url'],
])('rejects a normalized collision between %s and %s', (first, second) => {
  expect(() => parseFields([first, second], 'model')).toThrow(
    JSON.stringify(second),
  )
})
