import { readDocs } from './frontmatter'
import { excerptHtmlOf, stripHtml } from './render'
import listingOrders from './listing-orders.json'

// URL rules mirror Jekyll: front-matter `permalink` wins; otherwise
// /news/:year-:month-:day-:title/ with the date from front matter (falling
// back to the filename date), zero-padded.
export interface Post {
  slug: string // e.g. 2014-06-10-calconnect-welcomes-medred
  date: string // YYYY-MM-DD (authoritative publication date)
  title: string
  excerpt?: string
  categories: string[]
  url: string
  body: string
}

const parseDate = (v: unknown, fallback: string): string => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v)) return v.slice(0, 10)
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  return fallback
}

// Literal pattern: Vite inlines the files at build time.
const files = import.meta.glob('../content/posts/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>

const docs = readDocs(files, (key) => {
  const base = key.split('/').pop()!
  return base.replace(/\.adoc$/, '')
})

const withSlash = (p: string): string => (p.endsWith('/') ? p : `${p}/`)

// Jekyll's default slugify: lowercase, collapse non-alphanumeric runs
// into single dashes, trim edges (filenames like `2011-01-26--the-times`
// become `2011-01-26-the-times`).
const slugify = (s: string): string =>
  s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const toPost = (doc: ReturnType<typeof readDocs>[number]): Post => {
  const { id, frontmatter: fm, body } = doc
  const date = parseDate(fm.date, id.slice(0, 10))
  const slugTitle = slugify(id.slice(11))
  const cats = fm.categories == null ? [] : Array.isArray(fm.categories) ? fm.categories : String(fm.categories).split(/\s+/)
  return {
    slug: `${date}-${slugTitle}`,
    date,
    title: (fm.title as string) ?? slugTitle,
    // three states: undefined = no excerpt key (body-derived excerpt),
    // '' = `excerpt:` present but empty (Jekyll renders the notitle header
    // = empty), otherwise the excerpt text (first-paragraph cut)
    excerpt: fm.excerpt == null ? ('excerpt' in fm ? '' : undefined) : String(fm.excerpt),
    categories: cats.filter(Boolean),
    url: fm.permalink ? withSlash(fm.permalink) : `/news/${date}-${slugTitle}/`,
    body,
  }
}

export const posts: readonly Post[] = Object.freeze(
  docs
    // Jekyll drops `published: false` posts from production builds
    .filter((doc) => doc.frontmatter.published !== false)
    .map(toPost)
    // Jekyll's site.posts: date descending, ties broken by slug descending
    // (derived from the built-site oracle's same-date card ordering)
    .sort((a, b) => b.date.localeCompare(a.date) || b.slug.localeCompare(a.slug)),
)

export const postsByDate = (year: string): Post[] => posts.filter((p) => p.date.startsWith(`${year}-`))

// jekyll-archives sorts `date` ascending (Ruby sort_by is stable, so the
// site.posts slug-descending tie order carries through) then reverses:
// date descending, ties slug ascending.
export const postsByCategory = (cat: string): Post[] =>
  posts
    .filter((p) => p.categories.includes(cat))
    .sort((a, b) => b.date.localeCompare(a.date) || a.slug.localeCompare(b.slug))

export const years: readonly string[] = Object.freeze(
  [...new Set(posts.map((p) => p.date.slice(0, 4)))].sort((a, b) => b.localeCompare(a)),
)

export const postTeaser = (p: Post): string => stripHtml(excerptHtmlOf(p))

// Jekyll's Ruby sort ties for same-date posts are implementation-defined;
// the legacy build's observed per-listing order is captured in
// listing-orders.json (scripts/extract-listing-orders.mjs) and applied here
// so listing pages render in exactly the legacy sequence.
const orders = listingOrders as Record<string, string[]>

export const orderedByListing = (url: string, list: Post[]): Post[] => {
  const seq = orders[url]
  if (!seq) return list
  const idx = new Map(seq.map((u, i) => [u, i]))
  return [...list].sort(
    (a, b) => (idx.get(a.url) ?? Infinity) - (idx.get(b.url) ?? Infinity),
  )
}

export const postPlainText = (p: Post): string => stripHtml(p.body)
