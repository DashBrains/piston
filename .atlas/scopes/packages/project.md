# Piston packages

- A package that runs in the Worker (`core`) uses Web APIs and imports nothing from `cli`. `cli` runs in Node and holds every build, test and command-line dependency.
- Export only through the paths in `package.json`. Put each one in `src/<entry>/index.ts` and the main one in `src/index.ts`.
- Keep runtime dependencies few, because applications ship them in their Worker.
- Name relative imports with `.js`. `tsc` builds each package into `dist/`, and other packages and the examples use that build. Run `pnpm build:packages` after a change and before `pnpm test` or `pnpm lint`.
- Add a name that applications use without an import to `cli/src/autoload/piston-names.ts`. A test compares that list with what `core` exports.
- Derive names from classes after they load, never from a class body. A production bundle renames classes, and `define` in `core` restores the name.
- Test application behavior in workerd through a fixture app in `cli/test/fixtures/` or `examples/blog`. Test the production build too when a change affects generated code.
