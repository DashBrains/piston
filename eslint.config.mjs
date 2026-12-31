import dashbrains from '@dashbrains/eslint-config'

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.piston/**',
      '**/.cloudflare/**',
      '**/.claude/**',
      'packages/cli/test/fixtures/copy-*/**',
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
  {
    // The Workers runtime provides this module, so no package holds it.
    files: ['{packages,examples}/**/*.{ts,tsx}'],
    rules: {
      'import-x/no-unresolved': ['error', { ignore: ['^cloudflare:'] }],
    },
  },
  {
    // Piston autoloads views, and TypeScript reports a name that is unknown.
    files: ['{packages,examples}/**/*.tsx'],
    rules: {
      'react/jsx-no-undef': 'off',
      // It cannot see the htmlFor that {...form.label('title')} spreads.
      'jsx-a11y/label-has-associated-control': 'off',
    },
  },
  {
    // The fixtures use the packages of the one that tests them.
    files: ['packages/*/test/fixtures/**/*.{ts,tsx}'],
    rules: { 'import-x/no-extraneous-dependencies': 'off' },
  },
]
