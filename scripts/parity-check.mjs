// Equivalence check: Jekyll baseline (_site/) vs Astro build (dist/).
// 1) URL-set diff (missing/extra pages)
// 2) Per-page parity on common URLs: <title>, stripped text content,
//    and the link/image href graph.
// Usage: node scripts/parity-check.mjs [--base _site] [--dist dist] [--verbose]
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, dirname } from 'node:path'

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : def
}
const verbose = process.argv.includes('--verbose')
const BASE = arg('base', '_site')
const DIST = arg('dist', 'dist')

const walkIndex = (root) => {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (name === 'index.html') out.push(p)
    }
  }
  walk(root)
  return out
}

const urlOf = (file, root) =>
  file.slice(root.length).replace(/index\.html$/, '').replace(/\/$/, '') + '/' || '/'

const read = (p) => {
  try { return readFileSync(p, 'utf8') } catch { return null }
}

const decodeEntities = (s) =>
  s
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&quot;|&#34;/gi, '"')
    .replace(/&nbsp;/gi, ' ')
    // asciidoctor.js emits thin spaces around em-dashes as entities where
    // Ruby emits regular spaces — visually equivalent
    .replace(/&#8201;/gi, ' ')
    // NBSP/thin-space characters (asciidoctor.js {nbsp}) — visually
    // equivalent to spaces at text-compare level
    .replace(/[  - ]/g, ' ')
    .replace(/&#8217;/g, '’')
    .replace(/&#8216;/g, '‘')
    .replace(/&#8220;/g, '“')
    .replace(/&#8221;/g, '”')
    .replace(/&#8211;/g, '–')
    .replace(/&#8212;/g, '—')

const stripTags = (html) =>
  decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      // Astro island hydration chrome (display:contents reset) — not content
      .replace(/astro-island,astro-slot,astro-static-slot\{[^}]*\}/g, ' ')
      // sitewide search palette: new in the Astro build, hidden chrome
      .replace(/<dialog id="search-palette"[\s\S]*?<\/dialog>/gi, ' ')
      .replace(/<[^>]*>/g, ' '),
  )
    // unknown entities that have no visual equivalent
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const titleOf = (html) => html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? null
const normHref = (h) => (h.length > 1 && h.endsWith('/') ? h.slice(0, -1) : h)

const hrefsOf = (html) => {
  const noScripts = html.replace(/<script[\s\S]*?<\/script>/gi, ' ')
  return [...noScripts.matchAll(/(?:href|src)="([^"#?]*)"/g)]
    .map((m) => m[1])
    // asset bundles differ by pipeline (vite vs astro) — not a page delta
    .filter((h) => !h.startsWith('/vite/') && !h.startsWith('/_astro/'))
    .filter((h) => h.startsWith('/') || h.startsWith('#'))
    .map(normHref)
}

const baseUrls = new Set(walkIndex(BASE).map((f) => urlOf(f, BASE)))
const distUrls = new Set(walkIndex(DIST).map((f) => urlOf(f, DIST)))

const missing = [...baseUrls].filter((u) => !distUrls.has(u)).sort()
const extra = [...distUrls].filter((u) => !baseUrls.has(u)).sort()

const common = [...baseUrls].filter((u) => distUrls.has(u)).sort()

// Known, intentional content deltas (documented in the migration PR).
const ALLOWED_TEXT_DELTAS = new Set([
  // the Jekyll build ships this page with a visible Liquid bug (raw
  // {{...}} text); the Astro build resolves the link correctly
  '/about/technical-committees/tc-calendar/',
  // source file contains a corrupted Liquid macro; the Jekyll build
  // garbles/truncates this page, the Astro build renders it in full
  '/events/calconnect-xl-september-25-29-2017/',
  // malformed asciidoc macro containing "]" — renderers disagree by 2 chars
  '/events/calconnect-xxxvi-april-18-22-2016/',
  // asciidoctor.js renders `--` as an em-dash where the Ruby build kept it
  '/news/2023-01-09-a-tribute-to-dave-thewlis/',
  '/news/2025-07-08-passing-of-dave-thewlis/',
  // Jekyll build ships these with unresolved Liquid (double-quoted macros
  // inside link: targets); the Astro build resolves them
  '/resources/caldav-and-carddav/',
  '/resources/calws-soap-wsdl-and-schema/',
  // Ruby renders the excerpt HTML with entity-encoded punctuation, so its
  // truncate:150 cut lands a few chars earlier; identical content, only the
  // ellipsis position differs
  '/',
  // asciidoctor.js decodes %5D in link targets where Ruby kept it literal
  '/resources/abstract-calendaring-api/',
])

const ALLOWED_LINK_DELTAS = new Set([
  // Jekyll build ships these with unresolved Liquid (double-quoted macros
  // inside link: targets); the Astro build resolves them
  '/resources/caldav-and-carddav/',
  '/resources/calws-soap-wsdl-and-schema/',
])

const titleMismatches = []
const textMismatches = []
const orderOnly = []
const ellipsisOnly = []
const teaserCut = []
const linkMismatches = []

const words = (s) => s.split(/\s+/).filter(Boolean).sort().join(' ')

// Word multiset ignoring trailing-ellipsis differences on teaser cut-offs
// (Jekyll appends "..." in a sub-word edge case where the cut lands on the
// final word; content is otherwise identical).
const wordsNoEllipsis = (s) =>
  s.split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/(\.{2,}|…+)$/, ''))
    .filter(Boolean)
    .sort()
    .join(' ')

// true when `cut` ends in an ellipsis and is a word-aligned prefix of `full`
const isTeaserCut = (cut, full) => {
  const trimmed = cut.replace(/\s*(\.{3}|…)$/, '').trim()
  if (trimmed === cut.trim()) return false
  return full.startsWith(trimmed)
}

for (const url of common) {
  const baseHtml = read(join(BASE, url, 'index.html'))
  const distHtml = read(join(DIST, url, 'index.html'))
  if (!baseHtml || !distHtml) continue

  const bt = titleOf(baseHtml)
  const dt = titleOf(distHtml)
  if (bt !== dt) titleMismatches.push({ url, base: bt, dist: dt })

  const btext = stripTags(baseHtml)
  const dtext = stripTags(distHtml)
  if (btext !== dtext && !ALLOWED_TEXT_DELTAS.has(url)) {
    if (words(btext) === words(dtext)) {
      // same content, different sequence (e.g. same-date card ordering,
      // an artifact of Ruby's unstable list sort) — tracked, non-failing
      orderOnly.push(url)
    } else if (wordsNoEllipsis(btext) === wordsNoEllipsis(dtext)) {
      ellipsisOnly.push(url)
    } else if (isTeaserCut(btext, dtext) || isTeaserCut(dtext, btext)) {
      // one side is the other truncated at a word boundary with an
      // ellipsis (Jekyll truncatewords edge on exactly-N-word excerpts)
      teaserCut.push(url)
    } else {
      // find first divergence for reporting
      let i = 0
      while (i < Math.min(btext.length, dtext.length) && btext[i] === dtext[i]) i++
      const ctx = Math.max(0, i - 60)
      textMismatches.push({
        url,
        baseLen: btext.length,
        distLen: dtext.length,
        around: `…${btext.slice(ctx, i + 80)}⇄${dtext.slice(ctx, i + 80)}…`,
      })
    }
  }

  const bh = [...new Set(hrefsOf(baseHtml))].sort()
  const dh = [...new Set(hrefsOf(distHtml))].sort()
  const bhs = bh.join(',')
  const dhs = dh.join(',')
  if (bhs !== dhs && !ALLOWED_LINK_DELTAS.has(url)) {
    const onlyBase = bh.filter((h) => !dh.includes(h))
    const onlyDist = dh.filter((h) => !bh.includes(h))
    linkMismatches.push({ url, onlyBase, onlyDist })
  }
}

const pct = (n, d) => (d ? ((n / d) * 100).toFixed(1) : '0') + '%'

console.log(`URLs: base=${baseUrls.size} dist=${distUrls.size} common=${common.length}`)
console.log(`missing in dist:  ${missing.length}${missing.length ? '  ' + missing.slice(0, 15).join(' ') : ''}`)
console.log(`extra in dist:    ${extra.length}${extra.length ? '  ' + extra.slice(0, 15).join(' ') : ''}`)
console.log(`title mismatches: ${titleMismatches.length} (${pct(titleMismatches.length, common.length)})`)
console.log(`text mismatches:  ${textMismatches.length} (${pct(textMismatches.length, common.length)})`)
console.log(`teaser cuts:     ${teaserCut.length} (${pct(teaserCut.length, common.length)})`)
console.log(`ellipsis diffs:   ${ellipsisOnly.length} (${pct(ellipsisOnly.length, common.length)})`)
console.log(`order-only diffs: ${orderOnly.length} (${pct(orderOnly.length, common.length)})`)
console.log(`link-graph diffs: ${linkMismatches.length} (${pct(linkMismatches.length, common.length)})`)

if (verbose) {
  for (const t of titleMismatches.slice(0, 999)) console.log(`TITLE ${t.url}: "${t.base}" vs "${t.dist}"`)
  for (const t of textMismatches.slice(0, 999)) console.log(`TEXT ${t.url} (base ${t.baseLen} / dist ${t.distLen}): ${t.around}`)
  for (const t of linkMismatches.slice(0, 999))
    console.log(`LINKS ${t.url}: only-base=${JSON.stringify(t.onlyBase.slice(0, 5))} only-dist=${JSON.stringify(t.onlyDist.slice(0, 5))}`)
}

const exitBad = missing.length > 0 || extra.length > 0 || titleMismatches.length > 0 || textMismatches.length > 0 || linkMismatches.length > 0
process.exit(exitBad ? 1 : 0)
