// Round 3: the residue after rounds 1–2. Every mapping here was verified by
// hand against Wayback captures and the live site (see comments).
//
//   node scripts/linkfix/round3.mjs
//
// Unlike round 2 this understands Liquid-wrapped paths
// (link:{{'/path' | relative_url}}[text]), fixes the three excerpt fields that
// render through AsciiDoc, and repairs double-archived Wayback URLs.
import { readFileSync, writeFileSync } from 'node:fs'
import { globSync } from 'node:fs'

const files = globSync('src/content/**/*.{adoc,html}', { cwd: process.cwd() })

// [dead, replacement] — replacement is a live URL or a verified capture.
// Longest dead URL first so prefix collisions cannot bite.
const REPLACE = [
  // double-archived: unwrap to the working capture / the live page
  ['https://web.archive.org/web/20090126053702/https://web.archive.org/web/20131029100851/http://www.cbp.gov/xp/cgov/travel/id_visa/',
    'https://web.archive.org/web/20131029100851/http://www.cbp.gov/xp/cgov/travel/id_visa/'],
  ['https://web.archive.org/web/20241201210459/https://standards.calconnect.org/docs/cc-r-18003/2019/',
    'https://standards.calconnect.org/docs/cc-r-18003/2019/'],
  ['https://web.archive.org/web/20250925152112/https://www.britanniaarmsdowntown.com/',
    'https://web.archive.org/web/20250508051330/https://www.britanniaarmsdowntown.com/'],
  ['https://web.archive.org/web/20190804012053/https://web.archive.org/web/20170214133750/http://calconnect31.youcanbookme.com/accommodation.html',
    'https://web.archive.org/web/20160326182723/http://calconnect31.youcanbookme.com/accommodation.html'],
  ['https://web.archive.org/web/20190804012053/https://web.archive.org/web/20170214121854/http://calconnect31.youcanbookme.com/transport.html',
    'https://web.archive.org/web/20160326182218/http://calconnect31.youcanbookme.com/transport.html'],
  ['https://web.archive.org/web/20190804012053/https://web.archive.org/web/20170214182324/http://calconnect31.youcanbookme.com/venue.html',
    'https://web.archive.org/web/20160326182814/http://calconnect31.youcanbookme.com/venue.html'],
  ['https://web.archive.org/web/20160529131708/http://smoothsync.org:80/test',
    'https://web.archive.org/web/20150409062744/http://smoothsync.org:80/test/'],
  // own-domain fixes
  ['https://www.calconnect.org/resources/discussion-lists/-l',
    'https://www.calconnect.org/resources/discussion-lists/'],
  ['http://\\calconnect.org/observer', 'https://www.calconnect.org/events/observers/'],
  ['http://calconnect.org/observer', 'https://www.calconnect.org/events/observers/'],
  // dead externals with verified captures
  ['http://www.timetrade.com/', 'https://web.archive.org/web/20220711220225/https://www.timetrade.com/'],
  ['https://hockleykitchen.co.uk/', 'https://web.archive.org/web/20260506125228/https://hockleykitchen.co.uk/'],
  ['http://westfordregency.com/', 'https://web.archive.org/web/20260815184936/https://www.westfordregency.com/'],
  ['http://www.steelheadbrewery.com/', 'https://web.archive.org/web/20240423102709/http://www.steelheadbrewery.com/'],
  ['http://www.kolkovna-restaurant.cz/', 'https://web.archive.org/web/20220809054124/https://www.kolkovna-restaurant.cz/'],
  ['http://www.medred.com/', 'https://web.archive.org/web/20160506124555/http://medred.com/'],
  ['http://medred.com/', 'https://web.archive.org/web/20160506124555/http://medred.com/'],
  ['http://www.notifycorp.com/', 'https://web.archive.org/web/20201201080150/http://www2.notifycorp.com/'],
  ['http://www.softlysoftware.com/', 'https://web.archive.org/web/20221210080131/http://www.softlysoftware.com/'],
  ['http://www.oath.com/', 'https://web.archive.org/web/20230714004705/https://www.oath.com/'],
  ['http://www.oath.com', 'https://web.archive.org/web/20230714004705/https://www.oath.com/'],
  // corrupted markdown-ish link left over from the old site
  ['http://http://dotCal.com/news[dotCal.com/news]', 'dotCal.com/news'],
]

const UNLINK = [
  'http://caldav.calconnect.org/',
  'http://carddav.calconnect.org/',
  'https://caldav.widget.com:8443/',
  'http://smoothsync.org/',
  'https://smoothsync.org/',
  'http://www.ietf80.cz/',
  'http://www.simpliday.com/',
  'http://www.simpliday.com',
  'http://www.bedework.orgtimebridge/',
  'https://www.vvo-online.de/en/timetable/timetable-information/journeys?originid=33000296&destinationid=33000003',
  // internal pages that do not exist and have no capture
  '/misc/calconnect-xxxvi-optional-tours-saturday-23-april-2016/',
  '/resources/ietf-submissions/',
  '/sites/default/files/media/Vdr22.044_Arbeitgeberbestaetigung_engl-dmfs-GmbH.pdf/',
]

// Front matter excerpts render through AsciiDoc on article pages and listing
// cards, so their URLs become live links too. These three are unrecoverable;
// adjust the prose rather than escaping (NewsML copies the excerpt verbatim).
const EXCERPTS = [
  ['src/content/posts/2011-09-23-kerio-interview-with-dave-thewlis-calconnect-executive-director.adoc',
    'http://www.kerio.com/blog/qa-dave-thewlis-calconnect.',
    'https://web.archive.org/web/20260129194119/http://www.kerio.com/blog/qa-dave-thewlis-calconnect.'],
  ['src/content/posts/2013-02-10-veterans-administration-medical-appointment-scheduling-contest.adoc',
    ' (http://vascheduling.challenge.gov/)', ''],
  ['src/content/posts/2010-04-21-doug-day-s-icalendar-validator.adoc',
    ' See http://icalvalid.cloudapp.net/.', '.'],
]

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const stripLink = (text, v) => {
  // Optional trailing slash and a URL boundary: never eat the prefix of a
  // longer URL (…/test vs …/testimonials) and never match inside a capture.
  const u = escRe(v.replace(/\/$/, '')) + '/?'
  const boundary = '(?![A-Za-z0-9_/?#=&%:@~+-])(?!\\.\\w)'
  let out = text
  // AsciiDoc doesn't care whether the content came from Liquid; handle both.
  out = out.replace(new RegExp(`link:\\{\\{['"]${u}(#[^'"]*)?['"]\\s*\\|\\s*relative_url\\s*\\}\\}\\[([^\\]]*)\\]`, 'g'),
    (_m, _f, t) => (t.includes('://') ? `\\${t}` : t))
  out = out.replace(new RegExp(`link:${u}\\[([^\\]]*)\\]`, 'g'),
    (_m, t) => (t.includes('://') ? `\\${t}` : t))
  out = out.replace(new RegExp(`\\[([^\\]]*)\\]\\(${u}\\)`, 'g'), (_m, t) => t)
  out = out.replace(new RegExp(`<a\\s+href=["']${u}["'][^>]*>([\\s\\S]*?)</a>`, 'gi'), (_m, t) => t)
  // AsciiDoc autolink with link text: URL[text] -> text (escape if text is the URL)
  out = out.replace(new RegExp(`${u}\\[([^\\]]+)\\]`, 'g'),
    (_m, t) => (t.includes('://') ? `\\${t}` : t))
  out = out.replace(new RegExp(`${u}\\[\\]`, 'g'), () => `\\${v}`)
  // any remaining bare occurrence: escape so AsciiDoc emits text, not a link
  out = out.replace(new RegExp(`(?<![\\\\\\w])${u}${boundary}`, 'g'), () => `\\${v}`)
  return out
}

// Deduplicate by base URL so a entry with and without trailing slash applies once.
const replaceMap = new Map()
for (const [dead, to] of REPLACE) replaceMap.set(dead.replace(/\/$/, ''), to)
const unlinkSet = new Set(UNLINK.map((u) => u.replace(/\/$/, '')))

let hits = 0
for (const f of files) {
  let text = readFileSync(f, 'utf8')
  const before = text
  for (const [dead, to] of replaceMap) {
    const re = new RegExp(
      `(?<!web\\.archive\\.org/web/\\d{1,16}/)${escRe(dead)}/?(?![A-Za-z0-9_/?#=&%:@~+-])(?!\\.\\w)`, 'g')
    const m = text.match(re)
    if (m) { hits += m.length; text = text.replace(re, to) }
  }
  for (const dead of unlinkSet) {
    if (text.includes(dead)) { hits++; text = stripLink(text, dead) }
  }
  if (text !== before) writeFileSync(f, text)
}

for (const [f, from, to] of EXCERPTS) {
  const t = readFileSync(f, 'utf8')
  if (t.includes(to)) continue // idempotent: replacement already present
  if (!t.includes(from)) { console.log('excerpt MISS:', f); continue }
  writeFileSync(f, t.split(from).join(to))
}

console.log('body hits:', hits)
