import { request } from '../../../../dist/testing/index.js'

async function sendRequests(): Promise<void> {
  const response: Response = await request.get('/posts', {
    'unknown field': ['first', undefined, 3, false, new Date()],
  })

  void response

  await request.post('/posts', {
    attachment: new File(['data'], 'note.txt'),
    publishedAt: new Date(),
    finish: undefined,
  })

  await request.json.post('/posts', { payload: { tags: ['name', null] } })

  // @ts-expect-error Forms send scalar values and files.
  await request.post('/posts', { title: { text: 'Hello' } })
  // @ts-expect-error Forms do not send null.
  await request.patch('/posts/1', { title: null })
  // @ts-expect-error A query cannot contain a file.
  await request.get('/posts', { attachment: new File([], 'note.txt') })
  // @ts-expect-error Functions do not serialize as JSON values.
  await request.json.put('/posts/1', { title: () => 'Hello' })
}

void sendRequests
