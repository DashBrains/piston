export const PostFactory = factory(Post, ({ index }) => ({
  title: `Post ${index}`,
  body: 'Default body',
}))
