# MIGRATION-NOTES.md — calconnect.org: Jekyll → Astro

Lessons from the Jekyll 4.3 → Astro 7 migration (PR #122, issue #127). This is
the artifact the next migration in this network learns from.

## Old → new

| Old (Jekyll stack) | New (Astro stack) |
| --- | --- |
| Jekyll 4.3 + Liquid layouts/includes (`_layouts/`, `_includes/`) | Astro 7.4, static output (`output: 'static'`), `src/layouts/Base.astro` + `src/components/*.astro` |
| `jekyll-vite` + Vite 7.3.1 (asset pipeline bolted onto Jekyll) | Astro 7.4 with its embedded Vite 8 — no separate asset pipeline |
| Tailwind 4 via `@tailwindcss/postcss` + `tailwind.config.js` | Tailwind 4 via `@tailwindcss/vite` CSS-first: `@theme` tokens in `src/styles/global.css`, **no `tailwind.config.js`** |
| Vue SFCs `GlobalNav` / `SearchOverlay` / `ThemeToggle` (hydration on every page) | Static Astro header/nav; theme toggle = inline `<script>`; search = inline module script; only `NewsSearch.vue` remains as an island |
| jQuery-era leftovers in the legacy frontend | Removed — zero jQuery in the new build |
| Markdown/AsciiDoc through Jekyll plugins | Content in `src/content/` (494 `.adoc` + a few `.html` files), rendered at build time via the `asciidoctor` npm package; loaders in `src/lib/collections.ts` / `src/lib/posts.ts` use `import.meta.glob` |
| `jekyll-feed` (RSS) + `jekyll-archives` (year/category archives) | `src/pages/feed.xml.ts` (RSS), NewsML-G2 feed emitted by `scripts/newsml-emit.mjs` → `/newsml/` (validated by `scripts/newsml-validate.mjs`), archive pages under `src/pages/news/` |
| — | Pagefind site search (`pagefind --site dist` runs as part of `npm run build`) |

## Island hydration map

The migration's guiding rule: **ship static HTML unless interaction demands JS.**

- **Header / nav**: static HTML, no JS at all.
- **Theme toggle**: inline `<script>` in `src/layouts/Base.astro` — reads
  `localStorage.theme` with `prefers-color-scheme` fallback, sets `.dark` on
  `<html>` **before first paint** to avoid FOUC; the toggle handler writes the
  choice back to `localStorage`.
- **SearchPalette** (`src/components/SearchPalette.astro`): inline module script
  + Pagefind (`/pagefind/`), site-wide (Ctrl-K / header button).
- **NewsSearch.vue**: the only Astro island, `client:visible`, mounted on
  `/news/` only.
- **Everything else**: fully static, zero client JS.

Result: `dist/_astro/*.js` totals ~80 KB, almost all of it the Vue island
runtime + `NewsSearch` — the acceptance suite enforces a JS budget on this.

## Theming

- `@theme` tokens in `src/styles/global.css` were carried over from the old
  `_frontend/entrypoints/application.css`: Inter (`--font-sans`) / JetBrains
  Mono (`--font-mono`), indigo primary scale (`--color-primary-50…900`),
  cyan accent (`--color-accent-400/500`).
- Dark mode semantics are unchanged: class-based (`.dark` on `<html>`),
  `localStorage.theme` preference, system default via `prefers-color-scheme`.
  Because selectors key off the document-level `.dark` class, the same markup
  works in both themes without per-component branching.

## Routes

- `trailingSlash: 'always'` + `build.format: 'directory'` in `astro.config.mjs`
  reproduce Jekyll's trailing-slash directory URLs — this is what makes
  536/536 URL parity with the legacy oracle possible.
- `src/pages/404.astro` → `404.html` at the site root.
- `@astrojs/sitemap` emits `sitemap-index.xml`.
- `scripts/fix-redirect-stubs.mjs` runs post-build: Astro's static redirect
  stubs ship without an `<html>` wrapper (Pagefind warns); one pass wraps them.
  Since all URLs carry trailing slashes by config, no slash rewriting is needed.
- Canonical origin `https://www.calconnect.org` set via `site:` in
  `astro.config.mjs`.

## CI/CD

`build_deploy.yml` pipeline is now:

1. Node 24 (`actions/setup-node@v6`) + `npm ci`
2. `npm run build` (astro build → redirect-stub fixup → NewsML emit+validate → Pagefind)
3. **Acceptance suite**: `node tests/acceptance/run.mjs` — blocking, runs on
   every event (not just `pull_request`), checks the enumerated route map,
   theme, 404, and JS budget (issue #127 acceptance).
4. Pages artifact upload → deploy on `main`.

Notes:

- Issue #127 said "Node 22", but both `main` and this branch pin Node 24 —
  kept 24 for consistency; adjust if the project prefers 22.
- The old step `node scripts/parity-check.mjs || true` was removed from CI:
  `parity-check.mjs` exits 0 when the legacy oracle (`_site/`) is missing, and
  `|| true` masked any real failure — it checked nothing. `tests/acceptance/run.mjs`
  replaces it as the blocking gate.
- `scripts/parity-check.mjs` + `scripts/build-legacy-oracle.sh` remain as
  **local deep-verification tools**: full per-page content parity (title,
  text, link graph) vs a Jekyll oracle rebuilt from `main`. They are
  intentionally not in CI — they need Ruby and ~ten content patches applied
  to the oracle, so they're for release-time/manual verification, not every PR.
- `links.yml` (lychee) is unchanged and independent of this pipeline.

## Follow-ups

- **Dual category-archive systems**: `/news/category/x/` (explicit category
  landing pages, ported from `src/content/pages/news/category/`) coexist with
  jekyll-archives-style `/news/x/` pages (`/news/announcements/`,
  `/news/press-releases/`, …). Both are in the route map; pick one system and
  redirect the other.
- **Shared theme package extraction**: `@theme` tokens, dark-mode script, and
  the search palette are candidates for a shared package across the Ribose/
  CalConnect network sites.
- **~800 flaky external URLs**: tracked automatically by `links.yml` →
  auto-created "Link Checker Report" issues (`fail: false` so link rot never
  blocks a deploy).
- **NewsML-G2**: `/newsml/` feed is emitted and validated in every build;
  consumers should treat `newsml.xml` as the canonical feed going forward.
