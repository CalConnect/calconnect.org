# Link-rot cleanup tooling

One-off scripts used to repair the dead links reported by the link checker.
They are kept for provenance and for the next time a large batch of links
needs re-triaging; they are not part of the site build.

Pipeline, in order:

| Script | Input | What it does |
|---|---|---|
| `map-links.mjs` | lychee JSON report | Classifies every failing URL: curated internal rewrite, archive candidate, or bot-wall config exclude. |
| `probe-archive.mjs` | partial plan | Probes the Wayback availability API for queued dead links; records `ARCHIVE` (with capture URL) or `UNLINK`. |
| `apply-plan.mjs` | completed plan | Applies rewrites to `src/content` (AsciiDoc Liquid macros, plain macros, HTML/Markdown hrefs). |
| `round2.mjs` | failure list (`code<TAB>url`) | Second pass: live mappings, Wayback probing, unlink with AsciiDoc escaping. |
| `round3.mjs` | — | Hand-verified residue: unwraps double-archived URLs, fixes the three excerpt fields that render through AsciiDoc, repairs corrupted URL macros. |

The checker configuration lives in `.lychee.toml` at the repo root. Hosts listed
there are alive but refuse automated clients (bot walls, geo-blocks, paywalls);
re-review the list when a host changes its policy.

The workflow (`.github/workflows/links.yml`) updates the single rolling report
issue (#129) in place on every push to main. PR runs check links but never file.
