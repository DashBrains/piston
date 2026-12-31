# Piston

Piston is a Rails-style framework for Cloudflare Workers, built on [Hono](https://hono.dev) and [Drizzle](https://orm.drizzle.team). You write models, controllers, jobs and Durable Objects as plain classes. Piston derives the tables, queues, bindings and Worker config from them.

**Piston is at an early stage. There is no package to install yet.** The npm package `@pistonjs/core` is an older Express framework and is not related to this version.

```ts
export class Feed extends ApplicationModel.fields({
  url: string().required().unique(),
  title: string(),
}) {}

export class FetchFeedJob extends ApplicationJob.args({ feedId: number() }) {
  async perform() {
    const feed = await Feed.find(this.args.feedId)
  }
}

await FetchFeedJob.later({ feedId: feed.id })
```

The planned API is in [the design docs](website/content/docs/design).

## Development

You need Node.js 24 or later and pnpm 12.

```sh
pnpm install
pnpm dev
```

`pnpm dev` starts the website at `http://localhost:3000`. To run the example application, build the packages and start it.

```sh
pnpm build:packages
pnpm --filter blog dev
```

| Folder              | What it holds                                                   |
| ------------------- | --------------------------------------------------------------- |
| `packages/core`     | Controllers and routes, which run in the Worker                 |
| `packages/database` | Models, typed fields and D1 access, which run in the Worker     |
| `packages/cli`      | Autoloading, builds, migrations and tests, which run in Node.js |
| `examples/blog`     | An example application that grows with each feature             |
| `website`           | The documentation and home page                                 |

| Command               | What it does                                     |
| --------------------- | ------------------------------------------------ |
| `pnpm build`          | Builds the packages, the example and the website |
| `pnpm build:packages` | Builds only the packages                         |
| `pnpm test`           | Runs the tests, after `pnpm build:packages`      |
| `pnpm typecheck`      | Checks types, after `pnpm build`                 |
| `pnpm lint`           | Runs ESLint, after `pnpm build:packages`         |
| `pnpm format`         | Formats the repository                           |
| `pnpm format:check`   | Reports files to format                          |

## License

[MIT](LICENSE)
