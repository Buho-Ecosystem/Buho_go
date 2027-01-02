/**
 * Every stylesheet in the app is valid CSS.
 *
 * The dev server forgives a broken rule; the production build does not, and
 * stops. So a rule left without its body, or a brace too few, is caught
 * here: each component's styles and each .css file go through the same
 * parser the production build minifies with.
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'

const SRC = fileURLToPath(new URL('../', import.meta.url))
const files = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const path = join(dir, entry.name)
  return entry.isDirectory() ? (entry.name === 'node_modules' ? [] : files(path)) : [path]
})
/** A component's style blocks as plain CSS; `:deep()` and `:global()` are the compiler's own and are unwrapped. */
const stylesOf = (source) => [...source.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/g)]
  .filter(([, attributes]) => !/\blang=/.test(attributes))
  .map(([, , css]) => css.replace(/:(deep|global|slotted)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, '$2').replace(/v-bind\([^)]*\)/g, '0'))

test('every component\'s styles and every stylesheet parse', () => {
  const broken = []
  let checked = 0
  for (const file of files(SRC)) {
    const sheets = file.endsWith('.vue') ? stylesOf(readFileSync(file, 'utf8')) : file.endsWith('.css') ? [readFileSync(file, 'utf8')] : []
    for (const css of sheets) {
      checked += 1
      try {
        transform({ filename: file, code: Buffer.from(css), minify: true, errorRecovery: false })
      } catch (error) {
        broken.push(`${relative(SRC, file)}:${error.loc?.line ?? '?'} ${error.message}`)
      }
    }
  }
  assert.ok(checked > 50, `only ${checked} stylesheets found`)
  assert.deepEqual(broken, [])
})
