export const CommentFactory = factory(Comment, async ({ index, values }) => ({
  body: `Comment ${index}`,
  postId: values.postId ?? (await PostFactory.create()).id,
}))
