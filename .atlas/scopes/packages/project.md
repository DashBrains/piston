# Piston packages

- A package that runs in the Worker (`core`) uses Web APIs and imports nothing from `cli`. `cli` runs in Node, except `src/testing/`, which runs in the Worker during tests. It holds every build, test and command-line dependency.
- Export only through the paths in `package.json`. Put each one in `src/<entry>/index.ts` and the main one in `src/index.ts`.
- Keep runtime dependencies few, because applications ship them in their Worker.
- Name relative imports with `.js`. `tsc` builds each package into `dist/`, and other packages and the examples use that build. Run `pnpm build:packages` after a change and before `pnpm test` or `pnpm lint`.
- Add a name that applications use without an import to `cli/src/autoload/piston-names.ts`. A test compares that list with what `core` exports.
- A class file imports only what it needs while it loads, such as its base class. Never make generated files and class files import each other in a circle, because Vite can stop on one when two reloads overlap.
- Keep `keepNames` on in the bundle. Piston derives routes and tables from class names, and a bundle renames classes.
- Test application behavior in workerd through a fixture app in `cli/test/fixtures/` or `examples/blog`. Test the production build too when a change affects generated code.
- When a feature starts working, change its state in the `features` list of its page in `website/content/docs/design/`. The website builds its features page from those lists.
