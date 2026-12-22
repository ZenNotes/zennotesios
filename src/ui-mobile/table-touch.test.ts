import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, it } from 'node:test'
import postcss from 'postcss'

// Core 2.81.0 showed hover-only controls where nothing can hover, so on a phone
// the database Table's row Open sat over the end of every long name and a long
// title squeezed the always-shown select boxes. The shell hid the one and
// widened the other itself until core 2.81.1 did both; it carries no rule for
// either now, so these pin what it relies on.

const shellSource = readFileSync(new URL('./mobile.css', import.meta.url), 'utf8')
const shell = postcss.parse(shellSource)
const core = postcss.parse(
  readFileSync(new URL('../../node_modules/@zennotes/app-core/dist/styles/index.css', import.meta.url), 'utf8')
)
const table = readFileSync(
  new URL('../../node_modules/@zennotes/app-core/dist/components/DatabaseTableView.js', import.meta.url),
  'utf8'
)
const view = readFileSync(
  new URL('../../node_modules/@zennotes/app-core/dist/components/DatabaseView.js', import.meta.url),
  'utf8'
)
const formatBar = readFileSync(
  new URL('../../node_modules/@zennotes/app-core/dist/components/DatabaseFormatBar.js', import.meta.url),
  'utf8'
)
const button = readFileSync(
  new URL('../../node_modules/@zennotes/app-core/dist/components/ui/Button.js', import.meta.url),
  'utf8'
)

/** The declaration core applies to a selector on a screen that cannot hover. */
function whereNothingHovers(selector: string, property: string): postcss.Declaration | undefined {
  let result: postcss.Declaration | undefined
  core.walkAtRules('media', (media) => {
    if (media.params !== 'not all and (hover: hover) and (pointer: fine)') return
    media.walkRules((rule) => {
      if (!rule.selectors.includes(selector)) return
      rule.walkDecls(property, (decl) => { result = decl })
    })
  })
  return result
}

describe('the database Table on a phone', () => {
  it('has core drop the row Open that covered long names; the page glyph opens the page', () => {
    assert.match(table, /title: "Open page", className: "zn-hover-only absolute right-1\.5/)
    const display = whereNothingHovers('.zn-hover-only', 'display')
    assert.equal(display?.value, 'none')
    assert.equal(display?.important, true)
    assert.match(table, /title: hasContent \? 'Open page' : 'Open page \(empty\)', className: \[\s*'flex shrink-0/)
  })

  it('has core keep the select column wide enough for its box', () => {
    assert.match(table, /group\/sa w-10 min-w-10/)
    assert.match(table, /_jsx\("td", \{ className: \[\s*'w-10 min-w-10 /)
  })
})

describe('the database header on a phone', () => {
  const tools = ".zn-mobile.zn-phone header.glass-header:has(button[title='Show the underlying CSV text']) > .ml-auto"

  function shellDeclaration(selector: string, property: string): string | undefined {
    let result: string | undefined
    shell.walkRules((rule) => {
      if (rule.selector.replace(/\s+/g, ' ') !== selector) return
      rule.walkDecls(property, (decl) => { result = decl.value })
    })
    return result
  }

  it('holds the tools core wraps on one line, so the ... menu keeps its place beside them', () => {
    assert.match(view, /"ml-auto flex max-w-full flex-wrap items-center justify-end gap-1\.5"/)
    assert.match(button, /px-3/)
    assert.equal(shellDeclaration(tools, 'column-gap'), '0.25rem')
    assert.equal(shellDeclaration(`${tools} > button.px-3`, 'padding-inline'), '0.5rem')
  })

  // Core 2.102 renamed Raw CSV's title. Every rule here missed it, the button was
  // back on phones and the header took three lines, with every test passing.
  it('finds the header by the title core gives Raw CSV', () => {
    assert.ok(view.includes("'Show the underlying CSV text'"))
    assert.doesNotMatch(shellSource, /Toggle the underlying CSV text/)
    assert.equal(
      shellDeclaration(".zn-mobile.zn-phone header.glass-header button[title='Show the underlying CSV text']", 'display'),
      'none'
    )
  })

  // A totals row moves the summary up to where the round button is, over the sum.
  it('keeps the selection summary clear of the round button, as toasts are', () => {
    const summary = '.zn-mobile.zn-phone [data-db-selection-summary]'
    assert.equal(shellDeclaration(summary, 'position'), 'fixed')
    assert.ok(shellDeclaration(summary, 'bottom'))
    assert.equal(shellDeclaration(summary, 'bottom'), shellDeclaration('.zn-phone [data-toast-host]', 'bottom'))
  })

  it('holds the formatting tools on one line', () => {
    const bar = ".zn-mobile.zn-phone [role='toolbar'][aria-label='Cell formatting']"
    assert.match(formatBar, /role: "toolbar", "aria-label": "Cell formatting"/)
    assert.match(formatBar, /"data-db-tool": "number"/)
    assert.equal(shellDeclaration(bar, 'column-gap'), '0')
    assert.equal(shellDeclaration(`${bar} > span`, 'display'), 'none')
  })
})
