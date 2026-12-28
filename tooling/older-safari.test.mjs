import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parseAst } from 'vite'
import { LIBRARY_PATTERNS, lookbehindPatterns } from './older-safari.mjs'

const found = (code) => lookbehindPatterns(parseAst(code))

test('finds a lookbehind written as a literal or handed to RegExp', () => {
  assert.deepEqual(found(String.raw`const a = /(?<!\\)x/g`), [String.raw`(?<!\\)x`])
  assert.deepEqual(found('const a = RegExp(`(?<=a)b`, `g`)'), ['(?<=a)b'])
  assert.deepEqual(found('const a = { b: [new RegExp("(?<!a)b")] }'), ['(?<!a)b'])
})

test('lets named groups, plain strings and feature checks through', () => {
  assert.deepEqual(found('const a = /(?<year>\\d+)/'), [])
  assert.deepEqual(found('const a = "(?<=b)"'), [])
  assert.deepEqual(found('let ok; try { ok = !!new RegExp("(?<=1)(?<!1)") } catch { ok = false }'), [])
})

test('the patterns to replace are still the ones the libraries ship', async () => {
  const read = (path) => readFile(new URL(`../node_modules/${path}`, import.meta.url), 'utf8')
  const autolink = await read('mdast-util-gfm-autolink-literal/lib/index.js')
  const prettier = await read('prettier/plugins/markdown.mjs')
  assert.ok(autolink.includes(LIBRARY_PATTERNS[0].from))
  for (const { from } of LIBRARY_PATTERNS) assert.ok(prettier.includes(from), from)
})

test('counts the same line-break entities as the pattern Prettier ships', () => {
  const pattern = ({ from, to }, key) => {
    const [, body, flags] = /^\/(.*)\/([a-z]*)$/s.exec({ from, to }[key])
    return new RegExp(body, flags)
  }
  const shipped = pattern(LIBRARY_PATTERNS[1], 'from')
  const ours = pattern(LIBRARY_PATTERNS[1], 'to')
  const parts = ['&NewLine;', '&#10;', '&#x0A;', '\\', '\\\\', 'a', ' ', ';', '&']
  let seed = 11
  const next = (n) => (seed = (seed * 48271) % 2147483647) % n
  let matches = 0
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: next(10) + 1 }, () => parts[next(parts.length)]).join('')
    const count = [...text.matchAll(shipped)].length
    matches += count
    assert.equal([...text.matchAll(ours)].length, count, text)
  }
  assert.ok(matches > 5000)
})
