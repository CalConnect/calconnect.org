#!/usr/bin/env node
/**
 * Zero-dependency acceptance suite for the CalConnect Jekyll -> Astro migration
 * (issue #127: route parity — every URL in the enumerated route map resolves,
 * no 404s, no new redirects).
 *
 * Usage:
 *   node tests/acceptance/run.mjs                    # --root dist, map next to this script
 *   node tests/acceptance/run.mjs --root <dir> [--map <file>] [--skip <check>]...
 *
 * Checks: routes, theme, notfound, committed-output, js-budget, redirect-stubs.
 * Exit code 0 only if every non-skipped check passes. Final line is always:
 *   Summary: <passed>/<evaluated> passed
 * where <evaluated> excludes checks skipped via --skip and the informational
 * redirect-stubs check. Uses node built-ins only (no npm dependencies).
 */
import { createServer, request as httpRequest, Agent } from 'node:http'
import { readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join, dirname, resolve, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url))
const DEFAULT_MAP = join(SCRIPT_DIR, 'routes.json')

/**
 * Per-route client JavaScript budget, in bytes.
 *
 * Measurements (script tags + inline <script> bodies, the metric this check
 * uses) taken from the OLD Jekyll baseline _site (536 routes):
 *   - typical route ......... 5,553 B  (4,968 B app bundle + 585 B inline)
 *   - routes at 7,235 B ..... 22 (news listing pages with inline search data)
 *   - max route ............. 180,712 B (/news/: 174,503 B of inline island data)
 * Note the old app bundle statically imports a 57,484 B Vue chunk, so the OLD
 * stack actually shipped ~62,452 B of JS on every page even though only 4,968 B
 * appears as a top-level <script src> — this metric is blind to transitive
 * imports.
 *
 * The MIGRATED site is expected to ship, per page: a small theme-init inline
 * script (~1 KB), the theme/search module scripts (~4-8 KB), gtag + JSON-LD
 * (~1 KB), plus on /news/ one Vue island (its 149 KB data payload rides in an
 * astro-island HTML attribute, not a script body). Expected total ≈ 5-15 KB
 * typical, well under 32 KiB.
 *
 * 32,768 B (32 KiB) is comfortably above that small bundle while staying far
 * below the old baseline's per-route numbers (and below the old effective
 * 62,452 B bundle), so this check FAILS on the old stack — baseline runs must
 * pass `--skip js-budget`.
 */
const BUDGET = 32768

const ALL_CHECKS = ['routes', 'theme', 'notfound', 'committed-output', 'js-budget', 'redirect-stubs']

// ---------------------------------------------------------------------------
// normalization (must match the route-map generator exactly)
// ---------------------------------------------------------------------------

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0',
  copy: '\u00a9', reg: '\u00ae', trade: '\u2122', middot: '\u00b7',
  hellip: '\u2026', mdash: '\u2014', ndash: '\u2013',
  lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d',
  bull: '\u2022', laquo: '\u00ab', raquo: '\u00bb',
  deg: '\u00b0', plusmn: '\u00b1', times: '\u00d7', divide: '\u00f7',
  sect: '\u00a7', para: '\u00b6', euro: '\u20ac', pound: '\u00a3',
  yen: '\u00a5', cent: '\u00a2', sup2: '\u00b2', sup3: '\u00b3',
  frac12: '\u00bd', dagger: '\u2020', permil: '\u2030',
}

function decodeEntities(s) {
  return s.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]{1,31}));/g, (m, hex, dec, name) => {
    if (hex) return String.fromCodePoint(parseInt(hex, 16))
    if (dec) return String.fromCodePoint(parseInt(dec, 10))
    const v = NAMED_ENTITIES[name]
    return v !== undefined ? v : m
  })
}

function normalizeWs(s) {
  return s.replace(/\u200b/g, '').replace(/\s+/g, ' ').trim()
}

function normalizeText(s) {
  return normalizeWs(decodeEntities(s))
}

function visibleText(html) {
  return normalizeWs(decodeEntities(
    html
      .replace(/<(script|style|noscript)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  ))
}

function extractTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)
  return m ? normalizeText(m[1]) : ''
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function usage() {
  console.error('usage: node tests/acceptance/run.mjs [--root <dir>] [--map <file>] [--skip <check>]...')
  console.error(`checks: ${ALL_CHECKS.join(', ')}`)
}

function parseArgs(argv) {
  const opts = { root: 'dist', map: null, skip: new Set() }
  const need = (flag, i) => {
    if (i + 1 >= argv.length) {
      console.error(`error: ${flag} requires a value`)
      usage()
      process.exit(2)
    }
    return argv[i + 1]
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--root') { opts.root = need(a, i); i++ }
    else if (a === '--map') { opts.map = need(a, i); i++ }
    else if (a === '--skip') {
      const v = need(a, i); i++
      if (!ALL_CHECKS.includes(v)) {
        console.error(`error: unknown check "${v}" (checks: ${ALL_CHECKS.join(', ')})`)
        process.exit(2)
      }
      opts.skip.add(v)
    }
    else if (a === '--help' || a === '-h') { usage(); process.exit(0) }
    else {
      console.error(`error: unknown argument "${a}"`)
      usage()
      process.exit(2)
    }
  }
  return opts
}

// ---------------------------------------------------------------------------
// GitHub-Pages-semantics static server
// ---------------------------------------------------------------------------

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.eot': 'application/vnd.ms-fontobject',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.pdf': 'application/pdf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
}

function contentType(p) {
  const dot = p.lastIndexOf('.')
  return (dot >= 0 && MIME[p.slice(dot).toLowerCase()]) || 'application/octet-stream'
}

function startServer(root) {
  const server = createServer((req, res) => {
    let pathname
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    } catch {
      res.writeHead(400, { 'content-type': 'text/plain' })
      res.end('Bad Request')
      return
    }
    // Anchor everything under root: normalize resolves any "..", the "./" prefix
    // prevents an absolute-looking path from escaping.
    const fsPath = resolve(root, `.${pathname}`)
    if (fsPath !== root && !fsPath.startsWith(root + sep)) {
      res.writeHead(403, { 'content-type': 'text/plain' })
      res.end('Forbidden')
      return
    }

    const notFound = () => {
      const notFoundPage = join(root, '404.html')
      if (existsSync(notFoundPage)) {
        res.writeHead(404, { 'content-type': contentType('404.html') })
        res.end(readFileSync(notFoundPage))
      } else {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' })
        res.end('404 Not Found')
      }
    }

    let st = null
    try { st = statSync(fsPath) } catch { /* missing */ }

    if (st && st.isDirectory()) {
      if (!pathname.endsWith('/')) {
        // GitHub Pages: directory URL without trailing slash -> 301
        const q = req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : ''
        res.writeHead(301, { location: `${pathname}/${q}` })
        res.end()
        return
      }
      const index = join(fsPath, 'index.html')
      if (!existsSync(index)) return notFound()
      res.writeHead(200, { 'content-type': contentType(index) })
      res.end(readFileSync(index))
      return
    }
    if (st && st.isFile()) {
      res.writeHead(200, { 'content-type': contentType(fsPath) })
      res.end(readFileSync(fsPath))
      return
    }
    return notFound()
  })
  return new Promise((resolvePromise, reject) => {
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => resolvePromise(server))
  })
}

const keepAliveAgent = new Agent({ keepAlive: true, maxSockets: 32 })

function httpGet(port, path) {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', agent: keepAliveAgent }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolvePromise({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      }))
    })
    req.on('error', reject)
    req.end()
  })
}

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

function walk(dir, out = [], skip = new Set(['node_modules', '.git'])) {
  let entries
  try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const ent of entries) {
    if (ent.isDirectory() && skip.has(ent.name)) continue
    const p = join(dir, ent.name)
    if (ent.isDirectory()) walk(p, out, skip)
    else out.push(p)
  }
  return out
}

function formatBytes(n) {
  return `${n.toLocaleString('en-US')} B`
}

// ---------------------------------------------------------------------------
// checks
// ---------------------------------------------------------------------------

async function checkRoutes(port, routes) {
  const failures = []
  for (const r of routes) {
    const reasons = []
    let res
    try {
      res = await httpGet(port, encodeURI(r.path))
    } catch (e) {
      failures.push({ path: r.path, reasons: [`request failed: ${e.message}`] })
      continue
    }
    if (res.status !== 200) {
      reasons.push(`status ${res.status}${res.status >= 300 && res.status < 400 ? ` (redirect to ${res.headers.location || '?'})` : ''}`)
    } else {
      const title = extractTitle(res.body)
      if (title !== r.title) {
        reasons.push(`title mismatch: got "${title.slice(0, 90)}" want "${r.title.slice(0, 90)}"`)
      }
      const marker = normalizeText(r.marker)
      if (!marker) reasons.push('map entry has empty marker')
      else if (!visibleText(res.body).includes(marker)) {
        reasons.push(`marker not found in body: "${marker.slice(0, 70)}…"`)
      }
    }
    if (reasons.length) failures.push({ path: r.path, reasons })
  }

  if (failures.length) {
    for (const f of failures.slice(0, 20)) {
      console.log(`    ${f.path} — ${f.reasons.join('; ')}`)
    }
    if (failures.length > 20) console.log(`    … and ${failures.length - 20} more failing routes`)
    return { ok: false, detail: `${failures.length}/${routes.length} routes failed` }
  }
  return { ok: true, detail: `${routes.length}/${routes.length} routes returned 200 with matching title and marker` }
}

async function checkTheme(root, port) {
  // (a) dark-mode selectors in CSS on disk
  const cssFiles = walk(root).filter((f) => f.endsWith('.css'))
  const darkRe = /\.dark(\s|[{:,.>+~\[])|\[data-theme=["']?dark["']?\]/
  const darkCss = cssFiles.find((f) => darkRe.test(readFileSync(f, 'utf8')))
  if (!darkCss) {
    return { ok: false, detail: `no dark-mode selectors (.dark … / [data-theme="dark"]) in any of ${cssFiles.length} .css files under ${root}` }
  }

  // (b) theme-toggle button inside a <header> on the home route
  const res = await httpGet(port, '/')
  if (res.status !== 200) {
    return { ok: false, detail: `home route returned status ${res.status}` }
  }
  const headers = [...res.body.matchAll(/<header\b[^>]*>[\s\S]*?<\/header>/gi)]
  const inHeader = headers.some((h) => /id=["']theme-toggle["']/.test(h[0]))
  if (!inHeader) {
    return { ok: false, detail: 'id="theme-toggle" not found inside any <header> element on the home route' }
  }
  return { ok: true, detail: `dark-mode CSS found (${relative(root, darkCss)}) and theme-toggle present in home <header>` }
}

async function checkNotFound(root, port) {
  const missingPath = '/definitely-not-a-real-route-xyz/'
  const res = await httpGet(port, missingPath)
  const reasons = []
  if (res.status !== 404) reasons.push(`${missingPath} returned status ${res.status}, want 404`)
  if (!existsSync(join(root, '404.html'))) reasons.push('404.html missing at root of --root')
  return reasons.length
    ? { ok: false, detail: reasons.join('; ') }
    : { ok: true, detail: `${missingPath} returns 404 and 404.html exists` }
}

function checkCommittedOutput() {
  try {
    const scriptDir = SCRIPT_DIR
    const repoRoot = execFileSync('git', ['-C', scriptDir, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim()
    const files = execFileSync('git', ['-C', repoRoot, 'ls-files', '-z'], { encoding: 'utf8' })
      .split('\0').filter(Boolean)
    const forbidden = ['dist', '.astro', 'node_modules']
    const bad = files.filter((f) => f.split('/').some((seg) => forbidden.includes(seg)))
    if (bad.length) {
      for (const f of bad.slice(0, 10)) console.log(`    tracked build output: ${f}`)
      if (bad.length > 10) console.log(`    … and ${bad.length - 10} more`)
      return { ok: false, detail: `${bad.length} tracked file(s) under dist/, .astro/, or node_modules/` }
    }
    return { ok: true, detail: `no tracked files under dist/, .astro/, or node_modules/ (${files.length} tracked files scanned)` }
  } catch (e) {
    return { ok: false, detail: `git ls-files failed: ${e.message}` }
  }
}

function checkJsBudget(root, routes) {
  const rows = []
  const failures = []
  for (const r of routes) {
    const filePath = r.path === '/' ? join(root, 'index.html') : join(root, r.path, 'index.html')
    if (!existsSync(filePath)) {
      failures.push({ path: r.path, detail: 'route file missing on disk' })
      continue
    }
    const html = readFileSync(filePath, 'utf8')
    let bytes = 0
    const missing = []
    for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
      const srcM = m[1].match(/\bsrc\s*=\s*["']([^"']+)["']/i)
      if (srcM) {
        const src = srcM[1].split(/[?#]/)[0]
        if (/^(?:https?:)?\/\//i.test(src)) continue // external, not readable from root
        const target = src.startsWith('/') ? join(root, src) : join(dirname(filePath), src)
        if (!existsSync(target)) { missing.push(src); continue }
        bytes += statSync(target).size
      } else {
        bytes += Buffer.byteLength(m[2], 'utf8')
      }
    }
    if (missing.length) {
      failures.push({ path: r.path, detail: `missing script target(s): ${missing.join(', ')}` })
      continue
    }
    rows.push({ path: r.path, bytes })
    if (bytes > BUDGET) failures.push({ path: r.path, detail: `${formatBytes(bytes)} > budget ${formatBytes(BUDGET)}` })
  }

  // informational measurement (documents old-vs-new script weight)
  if (rows.length) {
    const sorted = [...rows].sort((a, b) => a.bytes - b.bytes)
    const top = [...rows].sort((a, b) => b.bytes - a.bytes).slice(0, 5)
    const median = sorted[Math.floor(sorted.length / 2)]
    console.log(`    budget ${formatBytes(BUDGET)}; measured ${rows.length} routes: min ${formatBytes(sorted[0].bytes)} (${sorted[0].path}), median ${formatBytes(median.bytes)}, max ${formatBytes(sorted[sorted.length - 1].bytes)} (${sorted[sorted.length - 1].path})`)
    console.log(`    heaviest: ${top.map((t) => `${t.path} ${formatBytes(t.bytes)}`).join(', ')}`)
  }

  if (failures.length) {
    for (const f of failures.slice(0, 20)) console.log(`    ${f.path} — ${f.detail}`)
    if (failures.length > 20) console.log(`    … and ${failures.length - 20} more routes over budget`)
    return { ok: false, detail: `${failures.length}/${routes.length} routes exceed the ${formatBytes(BUDGET)} JS budget` }
  }
  return { ok: true, detail: `all ${rows.length} routes ≤ ${formatBytes(BUDGET)} of client JavaScript` }
}

function checkRedirectStubs(root) {
  const htmlFiles = walk(root).filter((f) => f.endsWith('.html'))
  const stubs = []
  for (const f of htmlFiles) {
    if (readFileSync(f, 'utf8').includes('Redirecting to:')) {
      stubs.push(`/${relative(root, f).split(sep).join('/')}`)
    }
  }
  console.log(`    ${stubs.length} of ${htmlFiles.length} HTML files contain "Redirecting to:"`)
  for (const p of stubs.slice(0, 20)) console.log(`    stub: ${p}`)
  if (stubs.length > 20) console.log(`    … and ${stubs.length - 20} more`)
  return { ok: true, detail: `${stubs.length} redirect stub(s) (informational; mapped routes are validated by the routes check)` }
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main() {
  const opts = parseArgs(process.argv.slice(2))
  const root = resolve(process.cwd(), opts.root)
  const mapPath = opts.map ? resolve(process.cwd(), opts.map) : DEFAULT_MAP

  if (!existsSync(root) || !statSync(root).isDirectory()) {
    console.error(`error: --root directory not found: ${root}`)
    process.exit(2)
  }
  if (!existsSync(mapPath)) {
    console.error(`error: route map not found: ${mapPath}`)
    process.exit(2)
  }
  const map = JSON.parse(readFileSync(mapPath, 'utf8'))
  const routes = Array.isArray(map) ? map : map.routes
  if (!Array.isArray(routes) || routes.length === 0) {
    console.error(`error: route map contains no routes: ${mapPath}`)
    process.exit(2)
  }

  console.log(`root: ${root}`)
  console.log(`map: ${mapPath} (${routes.length} routes)`)
  for (const c of ALL_CHECKS) if (opts.skip.has(c)) console.log(`skip: ${c}`)

  const results = [] // { name, status: PASS|FAIL|SKIP|INFO, detail }
  const record = (name, r) => {
    results.push({ name, status: r.ok ? 'PASS' : 'FAIL', detail: r.detail })
    console.log(`${r.ok ? 'PASS' : 'FAIL'} ${name}: ${r.detail}`)
  }
  const skip = (name) => {
    results.push({ name, status: 'SKIP' })
    console.log(`SKIP ${name}`)
  }

  const needsServer = ['routes', 'theme', 'notfound'].some((c) => !opts.skip.has(c))
  let server = null
  let port = 0
  if (needsServer) {
    server = await startServer(root)
    port = server.address().port
  }

  try {
    if (!opts.skip.has('routes')) {
      console.log('check: routes (HTTP, GitHub Pages semantics)')
      record('routes', await checkRoutes(port, routes))
    } else skip('routes')

    if (!opts.skip.has('theme')) {
      console.log('check: theme')
      record('theme', await checkTheme(root, port))
    } else skip('theme')

    if (!opts.skip.has('notfound')) {
      console.log('check: notfound')
      record('notfound', await checkNotFound(root, port))
    } else skip('notfound')

    if (!opts.skip.has('committed-output')) {
      console.log('check: committed-output')
      record('committed-output', checkCommittedOutput())
    } else skip('committed-output')

    if (!opts.skip.has('js-budget')) {
      console.log('check: js-budget')
      record('js-budget', checkJsBudget(root, routes))
    } else skip('js-budget')

    if (!opts.skip.has('redirect-stubs')) {
      console.log('check: redirect-stubs (informational)')
      const r = checkRedirectStubs(root)
      results.push({ name: 'redirect-stubs', status: 'INFO', detail: r.detail })
      console.log(`INFO redirect-stubs: ${r.detail}`)
    } else skip('redirect-stubs')
  } finally {
    keepAliveAgent.destroy()
    if (server) server.close()
  }

  const evaluated = results.filter((r) => r.status === 'PASS' || r.status === 'FAIL')
  const passed = evaluated.filter((r) => r.status === 'PASS').length
  const allOk = evaluated.every((r) => r.status === 'PASS')
  console.log(`Summary: ${passed}/${evaluated.length} passed`)
  process.exit(allOk ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
