import { type Factory } from '../../../../dist/testing/index.js'

export async function checkFactoryTypes(): Promise<void> {
  const record: Post = await PostFactory.create({ body: null })
  const summary: string = record.summary()
  const records: Post[] = await PostFactory.createMany(2)

  // @ts-expect-error The model requires a title.
  factory(Post, () => ({ body: 'Missing the title' }))
  // @ts-expect-error A title must be a string.
  factory(Post, () => ({ title: 42 }))
  // @ts-expect-error Other names cannot become defaults.
  factory(Post, async () => ({ title: 'A post', category: 'News' }))
  // @ts-expect-error Other names cannot override defaults.
  await PostFactory.create({ category: 'News' })
  // @ts-expect-error Overrides must have the model's field types.
  await PostFactory.create({ title: 42 })

  void [summary, records]
}

// Without its type on one of them, TypeScript cannot infer either factory.
const FirstPost: Factory<typeof Post> = factory(Post, async () => ({
  title: (await FirstComment.create()).body,
}))

const FirstComment = factory(Comment, async ({ values }) => ({
  body: 'A comment',
  postId: values.postId ?? (await FirstPost.create()).id,
}))
