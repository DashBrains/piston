# Piston

Piston is a public, Rails-style framework for Cloudflare Workers, built on Hono. It targets Workers only. It renders views on the server and has no layer for browser code.

## Sources of truth

- `website/content/docs/design/` holds the design. The maintainer approved the parts that a page calls agreed. Ask before building the rest, and show the plan for each new piece before writing it. Update these pages when a decision changes. Behavior is planned until its tests pass in workerd.
- Do not port the old Express code.
- This repository is public. Never name, quote or describe private applications in it or on GitHub.

## Design rules

- Ship building blocks, not finished features. Piston holds what is hard to get right on Cloudflare or the same in every application. A generator writes what applications change. Leave the rest to Cloudflare or a library. Each block works alone.
- Prefer a default over an option. Every class must work with only its name and its body. Add an option when a real application needs a different value.
- Publish `@pistonjs/*` packages on one shared version. New applications start with `core`, `database`, `jobs`, `objects` and `storage`. `mail` and `better-auth` are optional. Ask before adding one.
- Autoload application classes and Piston's names at build time. Explicit imports still work.
- Type everything with TypeScript and check outside data with Zod. Infer types from code. Generate only the autoload name list.
- Name a class's data in the call it extends, as in `ApplicationModel.fields({})` and `ApplicationJob.args({})`. Use static fields for options. Do not add decorators or module registration.
- Share services with `use(Service)`, one instance per request, job or object call. Never keep request data in module state.
- Design test helpers with each feature. Its generator writes a test.
- Keep Drizzle, Hono and Cloudflare objects and types reachable.
- Touch a Durable Object's storage only from code inside it: its methods, its channel and controllers under `r.inside`. Other code calls its methods.
- Never hide a platform limit that changes results. Fail with an error that names the limit.

## Working commands and validation

- Install with `pnpm install --frozen-lockfile`.
- Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck` and `pnpm build` for what you changed. Build before `pnpm typecheck`, because it writes the route types. CI runs all four.
- `website/` deploys to Vercel. It is not a Worker. The Vercel project needs `ENABLE_EXPERIMENTAL_COREPACK=1` to use the pinned pnpm version.

## Authority and Git

- The maintainer approves merges, releases, deployments and npm publishing.
- Work on a branch and open a pull request against `main`.

## Replaced pack rules

- The `cloudflare-workers` rule to pass bindings explicitly applies to code inside the framework. Applications call `Feed.find(1)` without `env`, so the framework sets a context at each entry point and reads bindings from it.
