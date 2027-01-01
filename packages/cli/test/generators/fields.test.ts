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
    'Use string, text, integer, float, boolean, datetime, file, references or belongs_to.',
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
  ['author:references:public', 'References do not accept'],
  ['author:references:mime=text/plain', 'References do not accept'],
  ['title:string:public', 'Only file fields accept the public modifier.'],
  [
    'title:string:mime=text/plain',
    'Only file fields accept the mime modifier.',
  ],
  ['pdf:file:unique', 'File fields do not accept the unique modifier.'],
  ['pdf:file:min=1', 'File fields do not accept the min modifier.'],
  ['pdf:file:default=a.pdf', 'File fields do not accept the default modifier.'],
  ['pdf:file:public=true', 'Use public for this modifier.'],
  ['pdf:file:mime', 'Use mime=<value> for this modifier.'],
  ['pdf:file:mime=', 'List at least one MIME type'],
  ['pdf:file:mime=image', 'Invalid MIME type'],
  ['pdf:file:mime=image/', 'Invalid MIME type'],
  ['pdf:file:mime=/png', 'Invalid MIME type'],
  ['pdf:file:mime=image/*', 'Invalid MIME type'],
  ['pdf:file:mime=image/png,', 'Invalid MIME type'],
  ['pdf:file:mime=,image/png', 'Invalid MIME type'],
  ['pdf:file:mime=image/png;charset=utf-8', 'Invalid MIME type'],
  ['pdf:file:max=', 'whole number of bytes, kb or mb'],
  ['pdf:file:max=0', 'positive whole number'],
  ['pdf:file:max=0mb', 'positive whole number'],
  ['pdf:file:max=-1', 'whole number of bytes, kb or mb'],
  ['pdf:file:max=1.5mb', 'whole number of bytes, kb or mb'],
  ['pdf:file:max=10gb', 'whole number of bytes, kb or mb'],
  ['pdf:file=other', 'Unknown field type'],
  ['created_at:datetime', 'reserved'],
  ['to_json:string', 'reserved'],
])('identifies the invalid argument %s', (field, message) => {
  expect(() => parseFields([field], 'model')).toThrow(JSON.stringify(field))
  expect(() => parseFields([field], 'model')).toThrow(message)
})

test('parses file fields on models and forms', () => {
  expect(
    parseFields(
      [
        'pdf:file:required:max=10mb:mime=application/pdf',
        'image:file:public:mime=Image/PNG,image/jpeg,image/png',
        'thumb:file:max=512KB:hidden',
        'raw:file:max=1024',
        'note:file',
      ],
      'model',
    ),
  ).toMatchObject([
    {
      name: 'pdf',
      type: 'file',
      required: true,
      max: '10mb',
      maxBytes: 10 * 1024 * 1024,
      mime: ['application/pdf'],
      public: false,
      hidden: false,
    },
    {
      name: 'image',
      type: 'file',
      required: false,
      max: undefined,
      maxBytes: undefined,
      mime: ['image/png', 'image/jpeg'],
      public: true,
      hidden: false,
    },
    {
      name: 'thumb',
      type: 'file',
      max: '512kb',
      maxBytes: 512 * 1024,
      hidden: true,
    },
    { name: 'raw', type: 'file', max: 1024, maxBytes: 1024 },
    { name: 'note', type: 'file', max: undefined, mime: undefined },
  ])

  expect(
    parseFields(
      ['csv:file:required:max=2mb:mime=text/csv,text/plain', 'extra:file'],
      'form',
    ),
  ).toMatchObject([
    {
      name: 'csv',
      type: 'file',
      required: true,
      max: '2mb',
      maxBytes: 2 * 1024 * 1024,
      mime: ['text/csv', 'text/plain'],
      public: false,
    },
    { name: 'extra', type: 'file', required: false },
  ])
})

test('accepts hidden password fields and their limits in the model command', () => {
  expect(
    parseFields(['secret:password:required:min=6:max=12'], 'model-command'),
  ).toMatchObject([
    { type: 'password', hidden: true, required: true, min: 6, max: 12 },
  ])

  expect(() => parseFields(['secret:password'], 'model')).toThrow(
    'Unknown field type',
  )

  expect(() =>
    parseFields(['secret:password:unique'], 'model-command'),
  ).toThrow('Password fields accept required, min and max.')

  expect(() => parseFields(['secret:password:max=5'], 'model-command')).toThrow(
    'The password minimum must be at most the maximum.',
  )
})

test.each([
  'secret:password',
  'author:references',
  'name:string:unique',
  'status:string:hidden',
  'image:file:public',
  'title:string:public',
  'csv:file:min=1',
  'csv:file:default=a.csv',
])('rejects model-only fields on forms (%s)', (field) => {
  expect(() => parseFields([field], 'form')).toThrow(JSON.stringify(field))
})

test('rejects references, files and model-only modifiers on jobs', () => {
  expect(() => parseFields(['feed:references'], 'job')).toThrow(
    "Pass the record's id instead, as in feedId:integer.",
  )

  expect(() => parseFields(['feed:belongs_to=Feed'], 'job')).toThrow(
    'feedId:integer',
  )

  expect(() => parseFields(['pdf:file'], 'job')).toThrow(
    'Jobs do not accept files.',
  )

  expect(() => parseFields(['name:string:unique'], 'job')).toThrow(
    'Jobs do not accept the unique modifier.',
  )

  expect(() => parseFields(['secret:string:hidden'], 'job')).toThrow(
    'Jobs do not accept the hidden modifier.',
  )

  expect(() => parseFields(['name:string:public'], 'job')).toThrow(
    'Jobs do not accept the public modifier.',
  )

  expect(() => parseFields(['name:string:mime=text/plain'], 'job')).toThrow(
    'Jobs do not accept the mime modifier.',
  )

  expect(() => parseFields(['toString:string'], 'job')).toThrow('reserved')

  expect(
    parseFields(['id:integer', 'created_at:datetime'], 'job'),
  ).toMatchObject([
    { name: 'id', type: 'integer' },
    { name: 'createdAt', type: 'datetime' },
  ])
})

test('rejects references, files and model-only modifiers on channels', () => {
  expect(() => parseFields(['room:references'], 'channel')).toThrow(
    "Pass the record's id instead, as in roomId:integer.",
  )

  expect(() => parseFields(['room:belongs_to=Room'], 'channel')).toThrow(
    'roomId:integer',
  )

  expect(() => parseFields(['pdf:file'], 'channel')).toThrow(
    'Channels do not accept files.',
  )

  expect(() => parseFields(['slug:string:unique'], 'channel')).toThrow(
    'Channels do not accept the unique modifier.',
  )

  expect(() => parseFields(['secret:string:hidden'], 'channel')).toThrow(
    'Channels do not accept the hidden modifier.',
  )

  expect(() => parseFields(['slug:string:public'], 'channel')).toThrow(
    'Channels do not accept the public modifier.',
  )

  expect(() => parseFields(['slug:string:mime=text/plain'], 'channel')).toThrow(
    'Channels do not accept the mime modifier.',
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
