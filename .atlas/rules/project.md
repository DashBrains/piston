# Piston

Piston is a public, Rails-style framework for Cloudflare Workers, built on Hono. It targets Workers only. It renders views on the server and has no layer for browser code.

## Sources of truth

- `website/content/docs/design/` holds the proposed design. The maintainer has not approved it. Do not write framework code until they do. Update these pages in the same change when a decision changes. Its pages describe planned behavior until the code exists and its tests pass in workerd.
- Commits before the rebuild hold an unrelated Express version. Do not port code from it.
- This repository is public. Do not name, quote or describe private applications in code, docs, issues or commits.

## Design rules

- Prefer a default over an option. Every class must work with only its name and its body. Add an option when a real application needs a different value.
- Publish `@pistonjs/*` packages on one shared version. New applications start with `core`, `database`, `jobs`, `objects` and `storage`. `mail`, `auth` and `ai` are optional. Ask before adding one.
- Autoload application classes and Piston's names at build time. Explicit imports still work.
- Type everything with TypeScript and check outside data with Zod. Infer types from code. Generate only the autoload name list.
- Name a class's data in the call it extends, as in `ApplicationModel.fields({})` and `ApplicationJob.args({})`. Use static fields for options. Do not add decorators or module registration.
- Share services with `use(Service)`, one instance per request, job or object call. Never keep request data in module state.
- Design test helpers with each feature. Its generator writes a test.
- Keep Drizzle, Hono and Cloudflare types reachable. Users can drop to the platform API without leaving Piston.
- Touch a Durable Object's storage only from code inside it: its methods, its channel and controllers under `r.inside`. Other code calls its methods.
- Never hide a platform limit that changes results. Fail with an error that names the limit.

## Working commands and validation

- Install with `pnpm install --frozen-lockfile`.
- Run `pnpm format:check`, `pnpm lint`, `pnpm typecheck` and `pnpm build` for what you changed. Build once before `pnpm typecheck`, because the build writes the route types. CI runs all four on pull requests and on pushes to `main`.
- `website/` deploys to Vercel. It is not a Worker. The Vercel project needs `ENABLE_EXPERIMENTAL_COREPACK=1` to use the pinned pnpm version.

## Authority and Git

- The maintainer approves merges, releases, deployments and npm publishing. Commit and push only when asked.
- Work on a branch and open a pull request against `main`.

## Replaced pack rules

- The `cloudflare-workers` rule to pass bindings explicitly applies to code inside the framework. Applications call `Feed.find(1)` and `Store.get(id)` without passing `env`, so the framework sets a per-invocation context at each entry point and reads bindings from it.
