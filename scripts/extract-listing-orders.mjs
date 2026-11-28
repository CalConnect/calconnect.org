// Derives the exact post ordering of the legacy Jekyll build's news listings
// (year archives, jekyll-archives category pages, explicit category pages)
// and writes src/lib/listing-orders.json. Jekyll's Ruby sort ties for
// same-date posts are implementation-defined; this captures the observed
// order so the Astro build reproduces it byte-for-byte.
//
// Usage: node scripts/extract-listing-orders.mjs [_site]   (default: _site)
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const BASE = process.argv[2] ?? '_site'

const read = (url) => readFileSync(join(BASE, url, 'index.html'), 'utf8')

// legacy category layout: <article ... about="/news/<slug>/">
const aboutSeq = (html) =>
  [...html.matchAll(/<article[^>]*\sabout="([^"]+)"/g)].map((m) => m[1])

// news-card / year pages: card anchors <a href="/news/<slug>/" class="block p-5 ...
const cardSeq = (html) =>
  [...html.matchAll(/<a href="(\/news\/[^"]+)" class="block p-5 rounded-xl[^"]*"/g)].map((m) => m[1])

const orders = {}

// jekyll-archives category pages: /news/<category>/
for (const cat of ['announcements', 'current-events', 'general-information', 'member-focus', 'member-news', 'press-releases', 'special-focus', 'the-world-of-calendaring']) {
  orders[`/news/${cat}/`] = aboutSeq(read(`/news/${cat}/`))
}

// explicit category pages: /news/category/<category>/
for (const cat of ['announcements', 'current-events', 'general-information', 'press-releases', 'the-world-of-calendaring']) {
  orders[`/news/category/${cat}/`] = cardSeq(read(`/news/category/${cat}/`))
}

// year archives: /news/<year>/
const years = read('/news/').match(/href="\/news\/(\d{4})\/"/g)?.map((m) => m.match(/\d{4}/)[0]) ?? []
for (const year of years) {
  orders[`/news/${year}/`] = cardSeq(read(`/news/${year}/`))
}

for (const [url, seq] of Object.entries(orders)) {
  if (!seq.length) console.error(`warning: no cards extracted for ${url}`)
}

const out = 'src/lib/listing-orders.json'
writeFileSync(out, JSON.stringify(orders, null, 2) + '\n')
console.error(`wrote ${out} (${Object.keys(orders).length} listings, ${Object.values(orders).flat().length} entries)`)
