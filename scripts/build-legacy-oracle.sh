#!/usr/bin/env bash
# Rebuild the legacy Jekyll baseline (the parity "oracle") with the source-
# content fixes applied, so parity measures fixed-vs-fixed. See
# scripts/parity-check.mjs and the migration PR for context.
#
# Usage: scripts/build-legacy-oracle.sh [worktree-path]   (default /tmp/cc-oracle)
set -e
WT="${1:-/tmp/cc-oracle}"

git worktree remove --force "$WT" 2>/dev/null || true
git worktree add "$WT" main

cd "$WT"
python3 - <<'PYEOF'
import re

def patch(path, subs):
    s = open(path).read()
    for old, new in subs:
        if old in s:
            s = s.replace(old, new, 1)
    open(path, 'w').write(s)

# 1. XL event page: three corrupted macros
patch('_events/calconnect-xl-september-25-29-2017.adoc', [
    ('#test-schedule/" |Test Event for both basic information',
     '#test-schedule" | relative_url }}[CalConnect XXXIX Test Event] for both basic information'),
    ('link:{{"/events/event-registration-payment/" | to register for the developers forum/test event',
     'link:{{"/events/event-registration-payment/" | relative_url }}[CalConnect XL registration] to register for the developers forum/test event'),
])
# the PDF line contains mojibake bytes — replace by line prefix
p = '_events/calconnect-xl-september-25-29-2017.adoc'
lines = open(p).read().split('\n')
for i, l in enumerate(lines):
    if l.startswith('link:{{"/sites/default/files/media/ENG%20Kulturfo'):
        lines[i] = 'link:{{"/sites/default/files/media/ENG%20Kulturf%C3%B6rderabgabe%20copy.pdf" | relative_url }}[ENG Kulturförderabgabe copy.pdf]'
open(p, 'w').write('\n'.join(lines))

# 2. tc-calendar: page-liquid + link:link typo
patch('_about_pages/technical-committees/tc-calendar.adoc', [
    ('permalink: /about/technical-committees/:title/\n---\n\n\n== Background',
     'permalink: /about/technical-committees/:title/\n---\n:page-liquid:\n\n== Background'),
    ('link:link:{{"/resources/ietf-submissions/" | relative_url}}[IETF Submissions]',
     "link:{{'/resources/ietf-submissions/' | relative_url}}[IETF Submissions]"),
])

# 3./4. calws + caldav: page-liquid (attribute goes after the closing ---)
for p in ['_resources/code-artifacts/calws-soap-wsdl-and-schema.adoc',
          '_resources/getting-started/caldav-and-carddav.adoc']:
    s = open(p).read()
    body = s.split('---\n', 2)[2] if s.count('---') >= 2 else s
    if ':page-liquid:' not in body:
        s = s.replace('type: resources\n---\n', 'type: resources\n---\n:page-liquid:\n', 1)
    open(p, 'w').write(s)

# 5./6. xxxvi + abstract: nested-macro link text
patch('_events/calconnect-xxxvi-april-18-22-2016.adoc', [
    ('[link:{{"/misc/calconnect-xxxvi-optional-tours-saturday...]./" | relative_url}}[]',
     '[Optional Tours on Saturday 23 April 2016]'),
])
patch('_resources/7things/abstract-calendaring-api.adoc', [
    ('[link:{{"/membership]/" | relative_url}}[]', '[CalConnect membership]'),
])

# 7./8. Prague + Zürich posts
patch('_posts/2011-06-17-calconnect-announces-special-registration-fees-for-calconnect-xxii-in-prague.adoc', [
    ("or contact CalConnect via or website by e-mail at mailto:contact@calconnect.org' | relative_url}}[contact@calconnect.org].",
     "or contact CalConnect via our website by e-mail at link:{{'mailto:contact@calconnect.org' | relative_url}}[contact@calconnect.org]."),
])
patch('_posts/2012-08-24-calconnect-is-returning-to-europe-october-1-5-2012-z-rich-switzerland-hosted-by-google.adoc', [
    ("hosted by http://www.google.com' | relative_url}}[Google].",
     "hosted by link:{{'http://www.google.com' | relative_url}}[Google]."),
])

# 9. passing post: fold quote-block 4th attribute into the author (Ruby drops
#    the extra positional attribute; asciidoctor.js includes it)
patch('_posts/2025-06-24-passing-of-dave-thewlis.adoc', [
    ('[quote,,Jamie Clark, OASIS]', '[quote,,Jamie Clark of OASIS]'),
    ('[quote,,Iskander Akishev, Google]', '[quote,,Iskander Akishev of Google]'),
])
print('oracle patches applied')
PYEOF

npm ci
JEKYLL_ENV=production mise exec ruby@3.4.8 -- bundle exec jekyll build
echo "oracle ready: $WT/_site"
