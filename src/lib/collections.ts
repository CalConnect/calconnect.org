import { readDocs } from './frontmatter'

// Adoc-only collections. The handful of .html files that remain in the
// migrated trees are Liquid templates (listing pages) and are hand-ported
// as .astro routes — they never pass through here.
//
// Glob patterns are literals so Vite can inline the files at build time.
export interface Doc {
  collection: string
  id: string // path relative to collection root, no extension
  title: string
  url: string
  body: string
  frontmatter: Record<string, any>
}

const withSlash = (p: string): string => (p.endsWith('/') ? p : `${p}/`)

// Jekyll interpolates permalink placeholders per document (:title/:name/
// :slug = basename, :path = path sans extension).
const interpolatePermalink = (permalink: string, id: string): string => {
  const base = id.split('/').pop()!
  return withSlash(
    permalink
      .replace(/:(title|name|slug)/g, base)
      .replace(/:path/g, id),
  )
}

const makeCollection = (
  collection: string,
  files: Record<string, string>,
  prefix: string,
  mapId: (key: string) => string = (key) =>
    key.split(`${collection}/`)[1]!.replace(/\.adoc$/, ''),
): Doc[] =>
  readDocs(files, mapId)
    // Jekyll drops `published: false` docs from production builds
    .filter((doc) => doc.frontmatter.published !== false)
    .map(({ id, frontmatter: fm, body }) => ({
    collection,
    id,
    title: (fm.title as string) ?? `${id.split('/').pop()!}.adoc`,
    // Jekyll collection :title placeholder = basename (subdirectories do
    // not appear in URLs unless the permalink says so).
    url: fm.permalink ? interpolatePermalink(String(fm.permalink), id) : `${prefix}/${id.split('/').pop()!}/`,
    body,
    frontmatter: fm,
  }))

export const events = makeCollection('events', import.meta.glob('../content/events/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>, '/events')
export const eventPages = makeCollection('event-pages', import.meta.glob('../content/event-pages/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>, '/events')
export const about = makeCollection('about', import.meta.glob('../content/about/**/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>, '/about')
export const membership = makeCollection('membership', import.meta.glob('../content/membership/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>, '/membership')
export const resources = makeCollection('resources', import.meta.glob('../content/resources/**/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>, '/resources')

// Adoc pages under src/content/pages (the .html listing pages are
// hand-ported). Jekyll's `pages` collection used /:path/ permalinks, which
// these reproduce; front-matter permalinks still win.
export const pagesAdoc = makeCollection('pages', import.meta.glob('../content/pages/**/*.adoc', {
  query: '?raw', import: 'default', eager: true,
}) as Record<string, string>, '', (key) =>
  key.split('pages/')[1]!.replace(/\.adoc$/, ''),
).map((d) => ({ ...d, url: d.frontmatter.permalink ? interpolatePermalink(String(d.frontmatter.permalink), d.id) : `/${d.id.split('/').pop()!}/` }))

/** Events section, merged: both Jekyll collections shared /events/:title/. */
export const allEvents = Object.freeze(
  [...events, ...eventPages].sort((a, b) => a.title.localeCompare(b.title)),
)

const collationError = (() => {
  const seen = new Map<string, string>()
  for (const doc of allEvents) {
    const prev = seen.get(doc.url)
    if (prev) return `${doc.url} (${prev} vs ${doc.collection}/${doc.id})`
    seen.set(doc.url, `${doc.collection}/${doc.id}`)
  }
})()

if (collationError) throw new Error(`event URL collision: ${collationError}`)

export const docByCollection = (name: string): Doc[] =>
  name === 'about_pages' ? about
  : name === 'membership_pages' ? membership
  : name === 'events' ? events
  : name === 'resources' ? resources
  : []
