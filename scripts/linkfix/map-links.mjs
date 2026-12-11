// Link-rot mapper: takes lychee's error_map (JSON) and produces a
// replacement plan for every failing URL.
//
//   node scripts/linkfix/map-links.mjs /tmp/lychee-report.json /tmp/linkfix-plan.json
//
// Classification:
//   internal (site paths that 404) -> live equivalent | archive capture | UNLINK
//   external dead (404/410/ERR-DNS) -> archive capture | UNLINK
//   external alive-but-blocked (403/429/5xx bot walls, rate limits) -> CONFIG-EXCLUDE
//
// Archive availability is probed against the Wayback Machine; when a capture
// exists the plan records the direct capture URL, otherwise UNLINK (keep the
// anchor text, drop the dead href).
import { readFileSync, writeFileSync } from 'node:fs'

const [, , reportPath = '/tmp/lychee-report.json', outPath = '/tmp/linkfix-plan.json'] = process.argv

const report = JSON.parse(readFileSync(reportPath, 'utf8'))

// ---- collect failures: url -> { code, files: [] } -------------------------
const urlInfo = new Map()
for (const [file, errs] of Object.entries(report.error_map ?? {})) {
  for (const e of errs) {
    const url = e.url
    if (!urlInfo.has(url)) urlInfo.set(url, { code: String(e.status?.code ?? 'ERR'), files: [] })
    urlInfo.get(url).files.push(file.replace(/^dist\//, ''))
  }
}

// ---- helpers --------------------------------------------------------------
const livePaths = (() => {
  // the route map is enumerated from the built site manifest the caller
  // provides alongside; here we derive it from the repo's data instead
  return null
})()

const roman = { 1:'i',2:'ii',3:'iii',4:'iv',5:'v',6:'vi',7:'vii',8:'viii',9:'ix',10:'x',11:'xi',12:'xii',13:'xiii',14:'xiv',15:'xv',16:'xvi',17:'xvii',18:'xviii',19:'xix',20:'xx',21:'xxi',22:'xxii',23:'xxiii',24:'xxiv',25:'xxv',26:'xxvi',27:'xxvii',28:'xxviii',29:'xxix',30:'xxx',31:'xxxi',32:'xxxii',33:'xxxiii',34:'xxxiv',35:'xxxv',36:'xxxvi',37:'xxxvii',38:'xxxviii',39:'xxxix',40:'xl',41:'xli',42:'xlii',43:'xliii',44:'xliv',45:'xlv',46:'xlvi',47:'xlvii' }

const slugify = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

// live path list: passed in via LIVE_PATHS env (newline-separated), produced
// from `find dist -name index.html`
const live = (process.env.LIVE_PATHS ?? '').split('\n').filter(Boolean)

const findLive = (pred) => live.filter(pred).sort((a, b) => a.length - b.length)[0] ?? null

// ---- internal mappings ----------------------------------------------------
// hand-curated: old Drupal-era top-level pages -> current equivalents
const curatedInternal = {
  '/news/category/announcements': '/news/announcements/',
  '/news/category/current-events': '/news/current-events/',
  '/news/category/general-information': '/news/general-information/',
  '/news/category/member-focus': '/news/member-focus/',
  '/news/category/member-news': '/news/member-news/',
  '/news/category/press-releases': '/news/press-releases/',
  '/news/category/special-focus': '/news/special-focus/',
  '/news/category/the-world-of-calendaring': '/news/the-world-of-calendaring/',
  '/membership-categories-and-fees': '/membership/membership-categories-and-fees/',
  '/membershipfees': '/membership/membership-fee-payment/',
  '/whyjoin': '/membership/why-join/',
  '/members': '/membership/',
  '/mbrlist': '/membership/',
  '/dsa': '/membership/distinguished-service-award/',
  '/directors': '/about/board-directors/',
  '/currentwork': '/about/major-work-projects/',
  '/copyrightlicense': '/about/policies/copyright-and-licensing/',
  '/eventreports': '/events/past-events/',
  '/observer': '/events/observers/',
  '/workshopreg': '/events/event-registration-payment/',
  '/regtypes': '/events/event-registration-payment/',
  '/iopfees': '/events/conference-fees/',
  '/events/event-one-day-registration': '/events/event-registration-payment/',
  '/events/event-registration-payment/interop-observer-registration': '/events/event-registration-payment/',
  '/events/event-registration-payment/interop-participant-registration': '/events/event-registration-payment/',
  '/publicreviewdocuments': '/resources/public-review/',
  '/pubcomment_glossary': '/resources/public-review/',
  '/pubcommentlist': '/resources/public-review/',
  '/artifacts': '/resources/code-artifacts/',
  '/caldeveloperlist': '/resources/discussion-lists/',
  '/caladminlist': '/resources/discussion-lists/',
  '/developers': '/resources/discussion-lists/',
  '/starterlistcaldavcarddav': '/resources/caldav-and-carddav/',
  '/dstlinks': '/resources/daylight-saving-time/',
  '/dstreview': '/resources/daylight-saving-time/',
  '/blog': '/news/',
  '/resources/ietf-submissions': '/resources/ietf-submissions/',
  '/minutes': '/about/policies/policies-and-procedures/',
}

const plan = {}
const archiveCandidates = []
const configExclude = []

for (const [url, info] of urlInfo) {
  const { code } = info

  // ---------- internal ----------
  if (url.startsWith('file://')) {
    const path = url.replace(/^file:\/\/.*?\/dist/, '').split('#')[0]
    let target = curatedInternal[path] ?? null

    if (!target) {
      const m = path.match(/^\/calconnect(\d+)$/)
      if (m && roman[+m[1]]) {
        target = findLive((p) => p.startsWith(`/events/calconnect-${roman[+m[1]]}-`))
      }
    }
    if (!target && /^\/news\/\d{4}\/\d{2}\/\d{2}\//.test(path)) {
      // Drupal-era news path -> current /news/YYYY-MM-DD-<slug>/
      const [, y, mth, d, ...slug] = path.split('/').filter(Boolean)
      const want = slugify(slug.join('-'))
      target = findLive((p) => p.startsWith(`/news/${y}-${mth}-${d}-`) && slugify(p).includes(want))
    }
    if (!target && path.startsWith('/news/') && /^\/news\/\d{4}-/.test(path)) {
      // near-miss slug: same date prefix, fuzzy slug
      const base = path.split('#')[0].replace(/\/$/, '')
      target = findLive((p) => p.startsWith(base.slice(0, 16)))
    }
    if (!target && path.startsWith('/events/calconnect-')) {
      const sl = slugify(path)
      target = findLive((p) => slugify(p).startsWith(sl.slice(0, sl.length - 3)) || slugify(p) === sl.replace(/^events-/, ''))
    }
    if (!target) {
      const sl = slugify(path)
      target = findLive((p) => slugify(p) === sl)
    }
    if (target) {
      plan[url] = { action: 'REWRITE', to: target, code, files: info.files }
    } else {
      // unfixable internal path -> Wayback capture of the old site
      archiveCandidates.push({ url: `http://www.calconnect.org${path}`, kind: 'INTERNAL', planUrl: url, info })
    }
    continue
  }

  // ---------- external ----------
  if (['403', '429', '502', '503', '520'].includes(code)) {
    // alive but blocking automated clients (bot walls / rate limits)
    configExclude.push({ url, code, files: info.files })
    plan[url] = { action: 'CONFIG-EXCLUDE', code, files: info.files }
    continue
  }
  if (['301', '302', '307', '308'].includes(code)) {
    // redirect loops/rejections: probe and re-point to the final URL later;
    // treat as archive candidate only if dead
    archiveCandidates.push({ url, kind: 'EXTERNAL-REDIRECT', planUrl: url, info })
    continue
  }
  // 404 / 410 / 400 / 402 / 406 / 409 / 5xx / ERR (DNS/TLS dead)
  archiveCandidates.push({ url, kind: 'EXTERNAL-DEAD', planUrl: url, info })
}

writeFileSync(outPath.replace(/\.json$/, '-partial.json'), JSON.stringify({
  plan, archiveCandidates, configExclude,
}, null, 1))

console.log(`rewrite/config planned: ${Object.values(plan).filter((p) => p.action === 'REWRITE').length} rewrites, ${configExclude.length} config-excludes`)
console.log(`archive probes queued: ${archiveCandidates.length}`)
