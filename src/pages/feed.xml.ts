import type { APIRoute } from 'astro'
import { posts, postTeaser } from '../lib/posts'
import { SITE } from '../lib/data'

// Atom feed at jekyll-feed's canonical path /feed.xml.
const escapeXml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')

export const GET: APIRoute = async () => {
  const updated = new Date().toISOString()
  const entries = posts.slice(0, 50).map((p) => `  <entry>
    <title>${escapeXml(p.title)}</title>
    <id>${escapeXml(SITE.url + p.url)}</id>
    <link href="${SITE.url}${p.url}"/>
    <updated>${p.date}T00:00:00Z</updated>
    <summary>${escapeXml(postTeaser(p))}</summary>
    <author><name>${SITE.shortTitle}</name></author>
  </entry>`).join('\n')
  const body = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <title>${escapeXml(SITE.title)}</title>
  <subtitle>${escapeXml(SITE.description)}</subtitle>
  <id>${SITE.url}/feed.xml</id>
  <link href="${SITE.url}/"/>
  <link href="${SITE.url}/feed.xml" rel="self"/>
  <updated>${updated}</updated>
${entries}
</feed>
`
  return new Response(body, { headers: { 'Content-Type': 'application/atom+xml; charset=utf-8' } })
}
