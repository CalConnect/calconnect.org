// Post-build fixup for Astro's static redirect stubs: they ship without an
// <html> wrapper (pagefind warns). One pass makes pagefind quiet. All site
// URLs carry trailing slashes by config, so no slash rewriting is needed.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const dist = new URL('../dist/', import.meta.url).pathname

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })

let fixed = 0
for (const file of walk(dist)) {
  if (!file.endsWith('index.html')) continue
  const raw = readFileSync(file, 'utf8')
  if (!raw.includes('Redirecting to:')) continue
  const wrapped = `<!doctype html><html lang="en"><head>${raw
    .replace(/^<!doctype html>/i, '')
    .replace(/<body>/i, '</head><body>')
    .replace(/<\/body>/i, '')}</body></html>`
  writeFileSync(file, wrapped)
  fixed++
}
console.log(`redirect stubs fixed: ${fixed}`)
