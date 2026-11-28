import { parse as parseYaml } from 'yaml'

// One frontmatter reader for every content collection. The grammar of a
// migrated Jekyll file — optional `---` YAML block, then body — lives here
// and nowhere else.
export interface ContentDoc {
  /** file path relative to the collection root, without extension */
  id: string
  frontmatter: Record<string, any>
  body: string
}

const FM_RE = /^---\r?\n(?:([\s\S]*?)\r?\n)?---\r?\n?/

export const splitFrontmatter = (raw: string): Pick<ContentDoc, 'frontmatter' | 'body'> => {
  const match = raw.match(FM_RE)
  return {
    frontmatter: match ? (parseYaml(match[1] ?? '') ?? {}) : {},
    body: match ? raw.slice(match[0].length) : raw,
  }
}

export const readDocs = (
  files: Record<string, string>,
  idOf: (key: string) => string,
): ContentDoc[] =>
  Object.entries(files).map(([key, raw]) => ({
    id: idOf(key),
    ...splitFrontmatter(raw),
  }))
