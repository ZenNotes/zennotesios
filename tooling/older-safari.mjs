/**
 * The app installs from iOS 15.0, whose WebKit has no regular expression
 * lookbehind (Safari 16.4 brought it). A pattern holding one is a syntax
 * error there: the file it stands in does not load, and at launch that leaves
 * the splash color and nothing else (#136). `build.target` cannot help,
 * because a compiler can only move such a pattern into a RegExp() call, which
 * throws as well.
 *
 * Our own code has none (the core tests for it). This plugin gives the two
 * libraries that do an equal pattern without it, and fails the build when any
 * other one gets in.
 */
export const LIBRARY_PATTERNS = [
  {
    // mdast-util-gfm-autolink-literal, and Prettier's copy of it. findEmail
    // checks the character in front itself, with the same rule.
    from: String.raw`/(?<=^|\s|\p{P}|\p{S})([-.\w+]+)@(`,
    to: String.raw`/([-.\w+]+)@(`
  },
  {
    // Prettier counts these matches. The semicolon stays outside the match so
    // that it can stand in front of the next one.
    from: String.raw`/(?<!\\)(?:\\\\)*(?:&NewLine;|&#0*10;|&#[Xx]0*[Aa];)/g`,
    to: String.raw`/(?:^|[^\\])(?:\\\\)*&(?:NewLine|#0*10|#[Xx]0*[Aa])(?=;)/g`
  }
]

const LOOKBEHIND = /\(\?<[=!]/

/**
 * The lookbehind patterns in an ESTree program that run as written. A pattern
 * tried inside `try` is a library asking whether the engine has the feature.
 */
export function lookbehindPatterns(node, found = []) {
  if (Array.isArray(node)) {
    for (const item of node) lookbehindPatterns(item, found)
    return found
  }
  if (!node || typeof node.type !== 'string') return found
  if (node.type === 'Literal' && node.regex && LOOKBEHIND.test(node.regex.pattern)) found.push(node.regex.pattern)
  if ((node.type === 'NewExpression' || node.type === 'CallExpression') && node.callee.name === 'RegExp') {
    const [first] = node.arguments
    const text =
      first?.type === 'Literal' ? first.value : first?.type === 'TemplateLiteral' ? first.quasis[0].value.cooked : null
    if (typeof text === 'string' && LOOKBEHIND.test(text)) found.push(text)
  }
  for (const [key, value] of Object.entries(node)) {
    if (node.type === 'TryStatement' && key === 'block') continue
    if (value && typeof value === 'object') lookbehindPatterns(value, found)
  }
  return found
}

export function olderSafari() {
  return {
    name: 'zennotes-older-safari',
    apply: 'build',
    transform(code, id) {
      if (!id.includes('/node_modules/') || !LOOKBEHIND.test(code)) return null
      let next = code
      for (const { from, to } of LIBRARY_PATTERNS) next = next.replaceAll(from, () => to)
      return next === code ? null : { code: next, map: null }
    },
    generateBundle(_options, bundle) {
      const refused = Object.values(bundle).flatMap((file) => {
        if (file.type !== 'chunk' || !LOOKBEHIND.test(file.code)) return []
        return lookbehindPatterns(this.parse(file.code)).map((pattern) => `${file.fileName}: /${pattern}/`)
      })
      if (refused.length) this.error(`iOS 15 cannot load a regular expression with lookbehind:\n${refused.join('\n')}`)
    }
  }
}
