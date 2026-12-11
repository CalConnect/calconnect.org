// Round 2 of the link-rot cleanup.
//
//   node scripts/linkfix/round2.mjs [failures.txt]
//
// Input  : failures.txt (code<TAB>url, unique failures from a lychee report;
//          default /tmp/remaining4.txt)
// Output : rewritten sources in src/content and public/
//          /tmp/round2-report.json  (what happened to every URL)
//
// The first pass fixed every link that had a known live target. What is left
// splits three ways: URLs that now have a live equivalent (REWRITE), dead URLs
// with a Wayback capture (ARCHIVE), and dead URLs with neither (UNLINK).
import { readFileSync, writeFileSync } from 'node:fs'
import { globSync } from 'node:fs'

const inputPath = process.argv[2] ?? '/tmp/remaining4.txt'
const failures = readFileSync(inputPath, 'utf8').trim().split('\n')
  .map((l) => { const [code, ...rest] = l.split('\t'); return { code, url: rest.join('\t') } })

// ---- URLs with a known live replacement --------------------------------
const LIVE = {
  // own-domain pages that moved
  'http://calconnect.org/CD1007%20Timezone%20Service': 'https://www.calconnect.org/publications/CD1007%20Timezone%20Service.shtml',
  'http://calconnect.org/observer': 'https://www.calconnect.org/events/observers/',
  'http://calconnect.org/recommendations': 'https://www.calconnect.org/resources/daylight-saving-time/',
  'http://devguide.calconnect.org/Home': 'https://devguide.calconnect.org/',
  'http://www.calconnect.org/tc-xml': 'https://www.calconnect.org/about/technical-committees/closed-tcs/',
  'http://www.calconnect.org/timezoneworkshoplist': 'https://www.calconnect.org/resources/discussion-lists/',
  'http://www.calconnect.org/timezoneworkshopreq': 'https://www.calconnect.org/news/2008-12-18-timezone-workshop-at-microsoft/',
  'https://calconnect.org/news/announcing-the-calconnect-calendaring-developer-s-guide': 'https://www.calconnect.org/news/2016-07-11-announcing-the-calconnect-calendaring-developer-s-guide/',
  // standards site restructure: /csd/<id>.html -> /docs/<slug>/<year>/
  'https://standards.calconnect.org/csd/cc-10003.html': 'https://standards.calconnect.org/docs/cc-dir-10003/2019/',
  'https://standards.calconnect.org/csd/cc-10005.html': 'https://standards.calconnect.org/docs/cc-dir-10005/2019/',
  'https://standards.calconnect.org/csd/cc-10006.html': 'https://standards.calconnect.org/docs/cc-dir-10006/2019/',
  'https://standards.calconnect.org/csd/cc-10100.html': 'https://standards.calconnect.org/docs/cc-r-10100/2019/',
  'https://standards.calconnect.org/csd/cc-18003.html': 'https://standards.calconnect.org/docs/cc-r-18003/2019/',
  // mailing lists moved to the discussion-lists page
  'http://lists.calconnect.org/listinfo.cgi/caladmin-l-calconnect.org': 'https://www.calconnect.org/resources/discussion-lists/',
  'http://lists.calconnect.org/listinfo.cgi/caldeveloper-l-calconnect.org': 'https://www.calconnect.org/resources/discussion-lists/',
  'http://lists.calconnect.org/listinfo.cgi/pubcomment-l-calconnect.org': 'https://www.calconnect.org/resources/discussion-lists/',
  'http://lists.calconnect.org/listinfo.cgi/pubcomment-l-calconnect.org-l': 'https://www.calconnect.org/resources/discussion-lists/',
  'http://lists.calconnect.org/listinfo.cgi/timezonediscuss-l-calconnect.org': 'https://www.calconnect.org/resources/discussion-lists/',
  'https://oldlistarchives.calconnect.org/': 'https://www.calconnect.org/resources/discussion-lists/',
  // old OpenShift devguide host -> current devguide
  'http://devguide-calconnect.rhcloud.com/Home': 'https://devguide.calconnect.org/',
  'http://devguide-calconnect.rhcloud.com/How-to-Contribute': 'https://devguide.calconnect.org/about/contribute/',
  // internal assets / pages that moved
  '/assets/press-releases/JortePressRelease-redrafted-v2.1.pdf': '/docs/press-releases/JortePressRelease-redrafted-v2.1.pdf',
  'publications/miniopusecasesv1.0.pdf': '/publications/miniopusecasesv1.1.pdf',
  '/misc/calconnect-public-workshop-june-14-2017-calconnect-xxxix-seattle/': '/events/calconnect-xxxix-june-12-16-2017/',
  // legacy press-kit page (public/docs/press-releases/home.html)
  'ioppast.html': '/events/past-events/',
  'ioptesting.html': '/events/past-events/',
  'roundtable5.html': '/publications/roundtable5rpt.pdf',
  'roundtable6.html': '/publications/roundtable6rpt.pdf',
  'calconnect.gif': '/assets/images/logo-full-purple.svg',
}

// URLs that are dead with no live successor and no useful capture
const UNLINK_NO_PROBE = new Set([
  'http://caldav.calconnect.org/',
  'http://carddav.calconnect.org/',
  'http://caldav.widget.com:8443/',
  'http://caldav.widget.com:8443',
])

// hosts that are alive but block automated clients; handled in .lychee.toml
const HOST_EXCLUDE = ['usatoday.com', 'hongkongairport.com', 'myswitzerland.com', 'osehra.org', 'businesswire.com']

const hostOf = (u) => { try { return new URL(u).hostname } catch { return '' } }
const excluded = (u) => HOST_EXCLUDE.some((h) => hostOf(u).endsWith(h))
const accepted = (u) => /^https?:\/\/(www\.)?(booking\.com|binarytree\.com)\//.test(u)

// ---- Wayback probe ------------------------------------------------------
const probe = async (url) => {
  try {
    const res = await fetch(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`,
      { signal: AbortSignal.timeout(15000) })
    if (!res.ok) return null
    const data = await res.json()
    return data?.archived_snapshots?.closest?.url ?? null
  } catch { return null }
}
const withLimit = async (items, limit, fn) => {
  const out = []; let i = 0
  await Promise.all(Array.from({ length: limit }, async () => {
    while (i < items.length) { const idx = i++; out[idx] = await fn(items[idx]) }
  }))
  return out
}

const candidates = failures.filter((f) =>
  !f.url.startsWith('file://') && !(f.url in LIVE) && !UNLINK_NO_PROBE.has(f.url) && !excluded(f.url) && !accepted(f.url))

const captures = await withLimit(candidates.map((c) => c.url), 8, probe)

const actions = new Map() // url -> {action, to?, code}
for (const u of Object.keys(LIVE)) actions.set(u, { action: 'REWRITE', to: LIVE[u] })
for (const u of UNLINK_NO_PROBE) actions.set(u, { action: 'UNLINK' })
candidates.forEach((c, i) => {
  const cap = captures[i]
  actions.set(c.url, cap ? { action: 'ARCHIVE', to: cap.replace(/^http:/, 'https:') } : { action: 'UNLINK', code: c.code })
})

// ---- apply --------------------------------------------------------------
const files = globSync('src/content/**/*.{adoc,html}', { cwd: process.cwd() })
files.push('public/docs/press-releases/home.html')

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const stats = { rewrite: 0, archive: 0, unlink: 0, files: 0 }

const stripLink = (text, url) => {
  const u = escRe(url)
  let out = text
  out = out.replace(new RegExp(`link:${u}\\[([^\\]]*)\\]`, 'g'), (_m, t) => { stats.unlink++; return t || `\\${url}` })
  out = out.replace(new RegExp(`\\[([^\\]]*)\\]\\(${u}\\)`, 'g'), (_m, t) => { stats.unlink++; return t })
  out = out.replace(new RegExp(`<a\\s+href=["']${u}["'][^>]*>([\\s\\S]*?)</a>`, 'gi'), (_m, t) => { stats.unlink++; return t })
  // AsciiDoc autolink with link text: URL[text] -> text
  out = out.replace(new RegExp(`${u}\\[([^\\]]+)\\]`, 'g'), (_m, t) => { stats.unlink++; return t })
  // AsciiDoc autolink shown as URL text: keep the text, drop the anchor
  out = out.replace(new RegExp(`${u}\\[\\]`, 'g'), () => { stats.unlink++; return `\\${url}` })
  // any remaining bare occurrences: escape so AsciiDoc emits text, not a link
  out = out.replace(new RegExp(`(^|[^\\\\\\w])${u}`, 'g'), (_m, pre) => { stats.unlink++; return `${pre}\\${url}` })
  return out
}

for (const f of files) {
  let text
  try { text = readFileSync(f, 'utf8') } catch { continue }
  // Never touch YAML front matter: excerpts are rendered as plain text, and
  // escaping a URL there would surface the backslash verbatim.
  const head = text.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n/)
  const front = head ? head[0] : ''
  let body = text.slice(front.length)
  const before = body
  for (const [url, a] of actions) {
    // HTML sources may carry &amp; where the checker reports &, and paths may
    // carry a trailing slash that lychee normalizes away. Longest form first.
    let variants = [url]
    if (!/[?#]/.test(url)) variants = [url + '/', url]
    if (url.includes('&')) variants = [...variants, ...variants.map((v) => v.replace(/&/g, '&amp;'))]
    for (const v of variants) {
      if (!body.includes(v)) continue
      if (a.action === 'UNLINK') {
        body = stripLink(body, v)
      } else {
        const hits = body.split(v).length - 1
        body = body.split(v).join(a.to)
        stats[a.action === 'ARCHIVE' ? 'archive' : 'rewrite'] += hits
      }
    }
  }
  if (body !== before) { writeFileSync(f, front + body); stats.files++ }
}

writeFileSync('/tmp/round2-report.json', JSON.stringify(
  Object.fromEntries([...actions].map(([u, a]) => [u, a])), null, 1))
console.log(JSON.stringify(stats))
const counts = {}
for (const a of actions.values()) counts[a.action] = (counts[a.action] ?? 0) + 1
console.log('plan:', JSON.stringify(counts))
