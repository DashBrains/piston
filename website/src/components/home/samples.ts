export const hero = {
  heading: 'Build the whole app. Ship it to Workers.',
  description:
    'PistonJS is a full-stack framework built on Hono. You get Rails-style models, controllers, views, jobs and generators, already wired to Cloudflare.',
  designNote:
    'There is no package to install yet. This page shows the planned API.',
}

export const strokes = [
  {
    title: 'Intake',
    description: 'Hono matches the URL to a route.',
    code: 'GET /posts/42',
  },
  {
    title: 'Compression',
    description: 'Middleware loads the session and checks params.',
    code: 'before(authenticate)',
  },
  {
    title: 'Power',
    description: 'Your controller action does the work.',
    code: 'PostsController.show',
  },
  {
    title: 'Exhaust',
    description: 'The rendered view goes back to the browser.',
    code: '200 text/html',
  },
]

export const scaffold = {
  heading: 'One command writes the boring files',
  description:
    'Name a resource and its fields. Piston generates the migration, model, controller and views, and adds the routes. Then you have a page.',
  command: 'piston generate scaffold Post title:string body:text',
  files: [
    {
      id: 'db/migrate/0001_create_posts.sql',
      lang: 'sql',
      code: `CREATE TABLE posts (
  id integer PRIMARY KEY AUTOINCREMENT,
  title text NOT NULL,
  body text,
  created_at integer NOT NULL,
  updated_at integer NOT NULL
);`,
    },
    {
      id: 'app/models/post.ts',
      lang: 'typescript',
      code: `export class Post extends ApplicationModel.fields({
  title: string().required(),
  body: text(),
}) {
  comments = hasMany(() => Comment)
}`,
    },
    {
      id: 'app/controllers/posts_controller.ts',
      lang: 'typescript',
      code: `export class PostsController extends ApplicationController {
  async index() {
    const posts = await Post.latest()
    return this.render(Index, { posts })
  }

  async create() {
    const input = await this.params.permit(Post, 'title', 'body')
    const post = await Post.create(input)
    return this.redirect(post, { notice: 'Post created' })
  }
}`,
    },
    {
      id: 'app/views/posts/index.tsx',
      lang: 'tsx',
      code: `export default function Index({ posts }: { posts: Post[] }) {
  return (
    <Layout title="Posts">
      {posts.map((post) => (
        <article>
          <h2><LinkTo href={post}>{post.title}</LinkTo></h2>
        </article>
      ))}
    </Layout>
  )
}`,
    },
    {
      id: 'config/routes.ts',
      lang: 'typescript',
      code: `export default routes((r) => {
  r.root(HomeController, 'index')
  r.resources(PostsController)
})`,
    },
  ],
  preview: {
    heading: 'Posts',
    address: 'localhost:8787/posts',
    action: 'New post',
    posts: ['Hello from the edge', 'My second post'],
    edit: 'Edit',
  },
} as const

export const layers = {
  heading: 'You write the top layer',
  description:
    'Piston sits between your code and the platform. Nothing underneath is hidden, so you can reach past it when you need to.',
  items: [
    {
      title: 'Your app',
      description:
        'Models, views, routes and jobs. The only layer you write, and the only one that knows what your product does.',
      color: '#ff7a1a',
    },
    {
      title: 'PistonJS',
      description:
        "Conventions, generators and the wiring between your files. It finds things by name so you don't register them.",
      color: '#f0383c',
    },
    {
      title: 'Hono',
      description:
        'Matches requests and runs middleware. Its context is always one property away when you want it.',
      color: '#e6edf0',
    },
    {
      title: 'Cloudflare Workers',
      description:
        'Runs the result, with D1, Queues, R2, KV and Durable Objects bound by name.',
      color: '#b77a7e',
    },
  ],
}

export const features = {
  heading: "The parts you'd reach for next are already in the box",
  items: [
    {
      id: 'app/jobs/welcome_job.ts',
      title: 'Jobs',
      service: 'Queues',
      description:
        "Work that shouldn't hold up the page. Enqueue from a controller, and retries are handled for you.",
      lang: 'typescript',
      code: `export class WelcomeJob extends ApplicationJob.args({ userId: number() }) {
  static retries = 5

  async perform() {
    const user = await User.find(this.args.userId)
    await WelcomeMail.deliver(user)
  }
}

// anywhere in your app
await WelcomeJob.later({ userId: user.id })`,
    },
    {
      id: 'app/models/user.ts',
      title: 'Attachments',
      service: 'R2',
      description:
        'Declare a file on a model and it gets an upload field, a URL and cleanup when the record goes.',
      lang: 'tsx',
      code: `export class User extends ApplicationModel.fields({
  name: string().required(),
}) {
  avatar = hasOneAttached({ maxSize: '5mb' })
}

// in a view
<img src={user.avatar.url()} alt={user.name} />`,
    },
    {
      id: 'app/channels/room_channel.ts',
      title: 'Channels',
      service: 'Durable Objects',
      description:
        'Live updates over WebSockets. Each room keeps its own state, near the first caller.',
      lang: 'typescript',
      code: `export class RoomChannel extends ApplicationChannel {
  authorize() {
    return this.user.canJoin(this.room.id)
  }

  received(message: { body: string }) {
    return this.room.post(this.user.id, message.body)
  }
}

// from a job or a controller
await Room.get(roomId).post(user.id, 'Hello')`,
    },
    {
      id: 'app/controllers/home_controller.ts',
      title: 'Cache',
      service: 'Workers KV',
      description:
        'Wrap slow work in a function. Piston stores the result and hands it back until it expires.',
      lang: 'typescript',
      code: `async index() {
  const popular = await cache.fetch(
    'home/popular',
    { expiresIn: '10 minutes' },
    () => Post.popular().limit(5),
  )

  return this.render(Home, { popular })
}`,
    },
    {
      id: 'config/schedule.ts',
      title: 'Schedules',
      service: 'Cron Triggers',
      description:
        'Recurring work lives in one file, written in words you can read back.',
      lang: 'typescript',
      code: `export default schedule((every) => {
  every.day({ at: '06:00' }).run(DigestJob)
  every.hour().run(PruneSessionsJob)
})`,
    },
  ],
} as const

export const rails = {
  heading: 'You already know the parts',
  description:
    'If you have shipped a Rails app, this table is most of the learning curve.',
  rows: [
    ['Action Pack', 'Routes and controllers', 'Hono'],
    ['Active Record', 'Models and migrations', 'D1 or Postgres'],
    ['Action View', 'Views', 'Hono JSX'],
    ['Active Job', 'Jobs', 'Queues'],
    ['Active Storage', 'Attachments', 'R2'],
    ['Action Cable', 'Channels', 'Durable Objects'],
    ['Rails.cache', 'Cache', 'Workers KV'],
  ],
} as const

export const deployment = {
  heading: 'Deploying is the short part',
  description:
    'Piston creates the databases, queues and buckets your code needs once you confirm, runs pending migrations, then publishes the Worker.',
  command: 'piston deploy',
  output: [
    'Database blog-production is ready',
    'Queue blog-production-jobs is ready',
    'Ran 1 migration: create_posts',
    'Live at https://blog.example.workers.dev',
  ],
}

export const samples = [...scaffold.files, ...features.items] as const
