// NewsML-G2 repository emit: calconnect.org posts -> dist/newsml/
// (index NewsMessage + per-article full NewsItem + body rendition).
// Deterministic: index `sent` derives from the newest post date, so
// build-twice-compare is a valid CI gate.
import { readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { parse as parseYaml } from 'yaml'
import asciidoctorPkg from 'asciidoctor'
import { emitNewsml, validateOutput } from 'newsmlg2-ts'

const POSTS_DIR = join(process.cwd(), 'src/content/posts')
const OUT_DIR = join(process.cwd(), 'dist/newsml')

// Build output only — regenerate from scratch each run.
rmSync(OUT_DIR, { recursive: true, force: true })

const FM_RE = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/

const stripHtml = (s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()

const categoryLabel = (cat) => cat.replace(/-/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase())

// Same Liquid resolution + asciidoctor options as the site renderer
// (src/lib/render.ts) so wire bodies match on-site HTML.
const RELATIVE_URL_RE = /\{\{\s*(['"])([^{}'"]*?)\1\s*\|\s*relative_url\s*\}\}/gs
const converter = asciidoctorPkg()
const renderBody = (body) =>
  converter.convert(body.replace(RELATIVE_URL_RE, (_m, _q, path) => path), {
    safe: 'safe',
    standalone: false,
    attributes: { 'notitle': '', idseparator: '-' },
  })

const posts = readdirSync(POSTS_DIR)
  .filter((f) => /^\d{4}-\d{2}-\d{2}-.*\.adoc$/.test(f))
  .map((f) => {
    const raw = readFileSync(join(POSTS_DIR, f), 'utf8')
    const m = raw.match(FM_RE)
    const fm = m ? (parseYaml(m[1]) ?? {}) : {}
    const body = m ? raw.slice(m[0].length) : raw
    const stem = f.replace(/\.adoc$/, '')
    const fmDate = typeof fm.date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(fm.date) ? fm.date.slice(0, 10) : undefined
    const date = fm instanceof Date ? '' : (fmDate ?? stem.slice(0, 10))
    const cats = fm.categories == null ? [] : Array.isArray(fm.categories) ? fm.categories : String(fm.categories).split(/\s+/)
    return {
      date,
      slug: stem.slice(11),
      title: fm.title ?? stem.slice(11),
      author: null,
      description: fm.excerpt ? stripHtml(String(fm.excerpt)) : undefined,
      subjects: cats.filter(Boolean).map((c) => ({ name: categoryLabel(c), qcode: `calconnect:${c}` })),
      format: 'adoc',
      body,
    }
  })
  .filter((p) => p.date)
  .sort((a, b) => b.date.localeCompare(a.date))

const count = emitNewsml({
  spoke: {
    id: 'calconnect',
    name: 'CalConnect',
    base: 'https://www.calconnect.org',
    sender: 'CalConnect',
    guidPrefix: 'urn:calconnect:news:',
    postsPath: 'news',
  },
  posts,
  outDir: OUT_DIR,
  renderBody,
})

const errors = validateOutput(OUT_DIR, { guidPrefix: 'urn:calconnect:news:' })
if (errors.length) {
  for (const e of errors) console.error(`newsml: ${e}`)
  process.exit(1)
}
console.log(`newsml: ${count} item(s) -> dist/newsml (validated)`)
