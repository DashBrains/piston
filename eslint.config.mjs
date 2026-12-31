import dashbrains from '@dashbrains/eslint-config'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.output/**',
      '**/.vercel/**',
      '**/.source/**',
      '**/routeTree.gen.ts',
    ],
  },
  ...dashbrains,
  {
    files: ['website/**/*.{ts,tsx}'],
    rules: {
      // Vite adds the ?url suffix, which the resolver reads as a file name.
      // The build writes routeTree.gen.ts, so a fresh clone does not have it.
      'import-x/no-unresolved': [
        'error',
        { ignore: ['\\?url$', 'routeTree\\.gen$'] },
      ],
    },
  },
]
