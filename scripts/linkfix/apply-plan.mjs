// Applies the linkfix plan to the source trees.
//
//   node scripts/linkfix/apply-plan.mjs /tmp/linkfix-plan.json
//
// Handles the three source forms a link can take in the migrated content:
//   1. AsciiDoc Liquid macro   link:{{'/path' | relative_url}}[text]
//   2. plain AsciiDoc macro    link:/path[text]
//   3. HTML/Markdown           href="/path"   /   [text](/path)
// and the three actions:
//   REWRITE/ARCHIVE -> the target replaces the dead path/URL
//   UNLINK          -> the anchor text stays, the link wrapper is removed
//
// Component-generated URLs (category chips in NewsCard/DocsLayout) are
// handled in the components themselves, not here.
import { readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'

const planPath = process.argv[2] ?? '/tmp/linkfix-plan.json'
const plan = JSON.parse(readFileSync(planPath, 'utf8')).plan

// ---- aggregate plan entries by their site path (file:// URLs) or URL ------
const byPath = new Map() // dead path (e.g. /calconnect22) -> {action, to}
const byUrl = new Map() // dead external URL -> {action, to}

for (const [url, p] of Object.entries(plan)) {
  if (url.startsWith('file://')) {
    const path = url.replace(/^file:\/\/.*?\/dist/, '').split('#')[0]
    // one path can appear under several URL spellings (fragments, encodings);
    // prefer the strongest action: REWRITE > ARCHIVE > UNLINK
    const rank = { REWRITE: 3, ARCHIVE: 2, UNLINK: 1 }
    const prev = byPath.get(path)
    if (!prev || rank[p.action] > rank[prev.action]) byPath.set(path, p)
  } else if (p.action !== 'CONFIG-EXCLUDE') {
    byUrl.set(url, p)
  }
}

// ---- locate the source files that contain any dead path -------------------
const grep = (needle) => {
  try {
    return execSync(
      `grep -rl --include='*.adoc' --include='*.html' -F ${JSON.stringify(needle)} src/content 2>/dev/null`,
      { encoding: 'utf8' },
    ).trim().split('\n').filter(Boolean)
  } catch {
    return []
  }
}

const changed = new Map() // file -> current content (kept in sync with disk)
const fileOf = (f) => {
  if (!changed.has(f)) changed.set(f, readFileSync(f, 'utf8'))
  return changed.get(f)
}
const writeNext = (f, next) => {
  changed.set(f, next) // so the next rewrite of this file builds on this one
  writeFileSync(f, next)
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const escapeHtml = (s) => s.replace(/&/g, '&amp;')

const stats = { rewritten: 0, archived: 0, unlinked: 0 }

const applyToText = (text, dead, action, to) => {
  const esc = escapeRe(dead)
  let out = text
  let hits = 0

  if (action === 'UNLINK') {
    // fragment suffix may follow the path inside the quotes: /path#anchor
    // link:{{'/path#a' | relative_url}}[text]  ->  text
    const liquid = new RegExp(`link:\\{\\{['"]${esc}(#[^'"]*)?['"]\\s*\\|\\s*relative_url\\s*\\}\\}\\[([^\\]]*)\\]`, 'g')
    out = out.replace(liquid, (_m, _f, t) => { hits++; return t })
    // link:/path#a[text]  ->  text
    const macro = new RegExp(`link:${esc}(#[^\\[]*)?\\[([^\\]]*)\\]`, 'g')
    out = out.replace(macro, (_m, _f, t) => { hits++; return t })
    // [text](/path#a)  ->  text
    const md = new RegExp(`\\[([^\\]]*)\\]\\(${esc}(#[^)]*)?\\)`, 'g')
    out = out.replace(md, (_m, t) => { hits++; return t })
    // <a href="/path#a">…</a>  ->  inner
    const html = new RegExp(`<a\\s+href=["']${esc}(#[^"']*)?["'][^>]*>([\\s\\S]*?)</a>`, 'gi')
    out = out.replace(html, (_m, _f, inner) => { hits++; return inner })
  } else {
    const T = to
    // fragment suffix after the path is preserved, anchored on the new target
    // 1. Liquid macro: swap the path inside the braces
    const liquid = new RegExp(`(link:\\{\\{['"])${esc}(#[^'"]*)?(['"]\\s*\\|\\s*relative_url\\s*\\}\\})`, 'g')
    out = out.replace(liquid, (_m, a, frag, b) => { hits++; return a + T + (frag ?? '') + b })
    // 2. plain macro
    const macro = new RegExp(`(link:)${esc}(#[^\\[]*)?(\\[)`, 'g')
    out = out.replace(macro, (_m, a, frag, b) => { hits++; return a + T + (frag ?? '') + b })
    // 3. markdown
    const md = new RegExp(`(\\]\\()${esc}(#[^)]*)?(\\))`, 'g')
    out = out.replace(md, (_m, a, frag, b) => { hits++; return a + T + (frag ?? '') + b })
    // 4. html href
    const html = new RegExp(`(href=["'])${esc}(#[^"']*)?(["'])`, 'gi')
    out = out.replace(html, (_m, a, frag, b) => { hits++; return a + T + (frag ?? '') + b })
    // 5. image macro target  image::/path[...] / image:/path[...]
    const img = new RegExp(`(image:?)${esc}(#[^\\[]*)?(\\[)`, 'g')
    out = out.replace(img, (_m, a, frag, b) => { hits++; return a + T + (frag ?? '') + b })
  }
  stats[action === 'UNLINK' ? 'unlinked' : action === 'ARCHIVE' ? 'archived' : 'rewritten'] += hits
  return out
}

// internal paths: longest first so /news/category/x wins over /news/
const paths = [...byPath.keys()].sort((a, b) => b.length - a.length)

for (const dead of paths) {
  const p = byPath.get(dead)
  if (dead === '/' || dead === '/),') continue // handled manually below
  const files = grep(dead)
  for (const f of files) {
    const next = applyToText(fileOf(f), dead, p.action, p.to ?? '')
    writeNext(f, next)
  }
}

// external URLs
for (const [url, p] of byUrl) {
  const files = grep(url)
  for (const f of files) {
    const next = applyToText(fileOf(f), url, p.action, p.to ?? '')
    writeNext(f, next)
  }
}

writeFileSync('/tmp/linkfix-changed.json', JSON.stringify([...changed.keys()], null, 1))
console.log('files changed:', changed.size, JSON.stringify(stats))
