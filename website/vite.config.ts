import react from '@vitejs/plugin-react'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import { fumadocsMdx } from 'fumadocs-mdx/vite'
import { createShikiHighlighter } from 'fumadocs-core/highlight/shiki'
import { rehypeCodeFromHighlighter } from 'fumadocs-core/mdx-plugins/rehype-code.core'
import { nitro } from 'nitro/vite'
import { loadHighlighter } from './src/lib/highlight.server.mjs'

export default defineConfig({
  server: {
    port: 3000,
  },
  define: {
    'import.meta.env.VITE_SITE_URL': JSON.stringify(
      process.env.VITE_SITE_URL ||
        (process.env.VERCEL_PROJECT_PRODUCTION_URL
          ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
          : ''),
    ),
  },
  plugins: [
    fumadocsMdx({
      globalOptions: {
        mdxOptions: {
          rehypeCodeOptions: false,
          rehypePlugins: [
            () =>
              rehypeCodeFromHighlighter(
                ({ transformers }) =>
                  createShikiHighlighter(loadHighlighter, {
                    theme: 'piston',
                    transformers,
                  }),
                { tokens: 'html' },
              ),
          ],
        },
      },
    }),
    tailwindcss(),
    tanstackStart({
      prerender: {
        enabled: true,
      },
    }),
    react(),
    nitro({
      preset: 'vercel',
    }),
  ],
  resolve: {
    tsconfigPaths: true,
    alias: {
      tslib: 'tslib/tslib.es6.js',
    },
  },
})
