import asciidoctorPkg from 'asciidoctor'

// Jekyll's relative_url Liquid wrapper, resolved at render time — migrated
// sources stay byte-verbatim (no content rewriting), same policy as the
// ribose.com migration. The bounded path class (no braces/quotes) allows
// spaces and newlines without matching across unrelated macros.
const RELATIVE_URL_RE = /\{\{\s*(['"])([^{}'"]*?)\1\s*\|\s*relative_url\s*\}\}/gs

const preprocessLiquid = (source: string): string =>
  // %20-encode spaces: Ruby asciidoctor does this for link macro targets,
  // asciidoctor.js does not.
  source.replace(RELATIVE_URL_RE, (_m, _q, path) => path.replace(/ /g, '%20'))

const converter = asciidoctorPkg()

// jekyll-asciidoc defaults: no document title (layouts render h1 from
// front matter), hyphenated section ids.
const CONVERT_OPTS = {
  safe: 'safe' as const,
  standalone: false,
  attributes: { 'notitle': '', idseparator: '-' },
}

// Disk-memoized AsciiDoc rendering. Astro isolates lib modules per route,
// so a module-level memo alone would re-convert per page; the hash cache
// makes render cost independent of route count.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const CACHE_ROOT = join(process.cwd(), '.render-cache')

export const renderAdoc = (source: string): string => {
  const prepared = preprocessLiquid(source)
  const hash = createHash('sha1')
    .update(JSON.stringify(CONVERT_OPTS))
    .update(prepared)
    .digest('hex')
  const file = join(CACHE_ROOT, `${hash}.html`)
  if (existsSync(file)) return readFileSync(file, 'utf8')
  const html = converter.convert(prepared, CONVERT_OPTS) as string
  mkdirSync(CACHE_ROOT, { recursive: true })
  const tmp = `${file}.tmp-${process.pid}`
  writeFileSync(tmp, html)
  renameSync(tmp, file)
  return html
}

// Jekyll strip_html: remove tags outright (no whitespace inserted). Unlike
// Liquid output, Astro escapes interpolated text, so HTML entities must be
// decoded to real characters or they would render as literal "&#8217;".
export const stripHtml = (html: string): string =>
  stripHtmlRaw(html).replace(/\s+/g, ' ').trim()

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘',
  ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', deg: '°',
  plusmn: '±', times: '×', middot: '·', laquo: '«', raquo: '»', bull: '•',
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", thinsp: ' ',
}

export const stripHtmlRaw = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?)([0-9a-fA-F]+);/g, (_m, kind, code) => {
      const n = parseInt(code, kind.toLowerCase() === 'x' ? 16 : 10)
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : _m
    })
    .replace(/&([a-z][a-z0-9]*);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m)

// Jekyll truncatewords: split on /\s+/ counting empty tokens (Ruby
// semantics), cut at N, append "..." when truncated.
export const truncatewords = (text: string, n: number): string => {
  // Ruby's \s is exactly [ \t\r\n\f\v] — NBSP/thin-space (which
  // asciidoctor.js emits for {nbsp}) are word characters, not separators.
  const words = text.split(/[ \t\r\n\f\v]+/)
  // Ruby split(/\s+/, -1) semantics: leading empties dropped, trailing
  // ones kept — trailing whitespace makes the count exceed the limit and
  // trigger the ellipsis (oracle-verified against the Jekyll build).
  while (words.length && words[0] === '') words.shift()
  if (words.length <= n) return words.join(' ')
  return words.slice(0, n).join(' ') + '...'
}

/**
 * Plain-text excerpt for cards/meta; falls back to the body's first words.
 * Like Jekyll, the excerpt passes through AsciiDoc first so inline markup
 * (link macros, `--` dashes) renders the same way as the page body.
 */
export const excerptOf = (excerpt: string | undefined, body: string, words = 25): string => {
  if (excerpt) return truncatewords(stripHtmlRaw(renderAdoc(excerpt)), words)
  return truncatewords(stripHtmlRaw(renderAdoc(body)), words)
}

/**
 * jekyll-asciidoc's post.excerpt: the front-matter excerpt converted, or
 * the first paragraph block of the converted body. A multi-paragraph
 * front-matter excerpt is cut at the excerpt separator (first blank line);
 * an empty front-matter excerpt stays empty; a body without a paragraph
 * block (image-only opener) yields no text (oracle-verified).
 */
export const excerptHtmlOf = (post: { excerpt?: string; body: string; title?: string }): string => {
  if (post.excerpt === undefined) {
    const rendered = renderAdoc(post.body)
    const pEnd = rendered.indexOf('</p>')
    return pEnd >= 0 ? rendered.slice(0, pEnd + 4) : ''
  }
  // `excerpt:` present but empty: Jekyll converts the document header
  // WITHOUT the notitle attribute, so the excerpt renders the title.
  if (post.excerpt === '') return renderAdoc(post.title ?? '')
  const firstParagraph = post.excerpt.split(/\n[ \t]*\n/)[0]
  return renderAdoc(firstParagraph)
}
