// @ts-check
import { createHighlighterCore } from 'shiki/core'
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript'
import shellscript from 'shiki/langs/shellscript.mjs'
import sql from 'shiki/langs/sql.mjs'
import tsx from 'shiki/langs/tsx.mjs'
import typescript from 'shiki/langs/typescript.mjs'
import { piston } from './piston-shiki.mjs'

/** @type {Promise<import('shiki/core').HighlighterCore> | undefined} */
let highlighter

export function loadHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [piston],
    langs: [typescript, tsx, shellscript, sql],
    engine: createJavaScriptRegexEngine(),
  })

  return highlighter
}
