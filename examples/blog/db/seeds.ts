const welcome = await Post.create({
  title: 'Welcome to the blog',
  body: 'This post came from db/seeds.ts. Run pnpm db:reset to start from a clean local database.',
  publishedAt: new Date('2026-12-29T12:00:00Z'),
})

const guide = await Post.create({
  title: 'Working with local D1',
  body: 'Piston runs migrations and seeds against the same local D1 database that development uses.',
  publishedAt: new Date('2026-12-30T15:30:00Z'),
})

await Post.create({
  title: 'Upcoming notes',
  body: 'Draft posts stay off the home page until they have a publication date.',
})

await Comment.create({
  body: 'Glad to see the database seeded.',
  postId: welcome.id,
})

await Comment.create({
  body: 'Try editing this post or adding another comment.',
  postId: welcome.id,
})

await Comment.create({
  body: 'Local D1 keeps its rows across restarts until you reset it.',
  postId: guide.id,
})
