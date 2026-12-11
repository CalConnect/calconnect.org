// Probes the Wayback Machine availability API for every queued dead link and
// completes the plan: each dead URL becomes an archive.org capture when one
// exists, otherwise UNLINK (the anchor text stays, the href is dropped).
//
//   node scripts/linkfix/probe-archive.mjs /tmp/linkfix-plan-partial.json /tmp/linkfix-plan.json
import { readFileSync, writeFileSync } from 'node:fs'

const [, , partialPath = '/tmp/linkfix-plan-partial.json', outPath = '/tmp/linkfix-plan.json'] = process.argv
const partial = JSON.parse(readFileSync(partialPath, 'utf8'))

const probe = async (url) => {
  const api = `https://archive.org/wayback/available?url=${encodeURIComponent(url)}`
  try {
    const res = await fetch(api, { signal: AbortSignal.timeout(15000) })
    if (!res.ok) return null
    const data = await res.json()
    return data?.archived_snapshots?.closest?.url ?? null
  } catch {
    return null
  }
}

const results = []
const withLimit = async (items, limit, fn) => {
  const out = []
  let i = 0
  const workers = Array.from({ length: limit }, async () => {
    while (i < items.length) {
      const idx = i++
      out[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return out
}

const captures = await withLimit(partial.archiveCandidates, 8, (c) => probe(c.url))

partial.archiveCandidates.forEach((c, i) => {
  const capture = captures[i]
  const action = capture
    ? { action: 'ARCHIVE', to: capture.replace(/^http:/, 'https:'), original: c.url, code: c.info.code, files: c.info.files }
    : { action: 'UNLINK', original: c.url, code: c.info.code, files: c.info.files }
  partial.plan[c.planUrl] = action
})

const counts = {}
for (const p of Object.values(partial.plan)) counts[p.action] = (counts[p.action] ?? 0) + 1

writeFileSync(outPath, JSON.stringify(partial, null, 1))
console.log('plan complete:', JSON.stringify(counts))
