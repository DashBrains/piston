import { expect, test } from 'vitest'

declare global {
  interface ImportMeta {
    /** Vite replaces the call with the files that match. */
    glob(pattern: string, options: object): Record<string, string>
  }
}

const files = import.meta.glob('../src/*/*.ts', {
  eager: true,
  import: 'default',
  query: '?raw',
})

/** The folders that each folder imports, and the file it names in them. */
const imports = Object.entries(files).flatMap(([path, source]) => {
  const folder = path.split('/')[2] ?? ''

  return [...source.matchAll(/from '\.\.\/([^/']+)\/([^']+)'/g)].map(
    ([, target = '', file = '']) => ({ folder, target, file }),
  )
})

test('a folder imports another one through its index', () => {
  expect(imports.length).toBeGreaterThan(10)
  expect(imports.filter(({ file }) => file !== 'index.js')).toEqual([])
})

test('the folders do not form a circle', () => {
  const waiting = new Set(imports.map(({ folder }) => folder))

  for (;;) {
    const free = [...waiting].find((folder) =>
      imports.every(
        (item) => item.folder !== folder || !waiting.has(item.target),
      ),
    )

    if (free === undefined) break

    waiting.delete(free)
  }

  expect([...waiting]).toEqual([])
})
