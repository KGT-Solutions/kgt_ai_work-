#!/usr/bin/env python3
"""Stamp metadata on the Roadmap Brief and publish it to docs/pdf/."""
import fitz, pathlib

BUILD = pathlib.Path(__file__).parent
doc = fitz.open(BUILD / 'roadmap-brief.pdf')
if doc.page_count != 2:
    raise SystemExit(f'expected exactly 2 pages, got {doc.page_count} — content overflowed')
doc.set_metadata({
    'title': 'KGT Orb — Roadmap Brief',
    'author': 'KGT Solutions',
    'subject': 'The two-page summary of the KGT Orb roadmap: what remains to be built, '
               'and the order their dependencies allow.',
    'keywords': 'KGT Orb, roadmap, priorities, product, ai.kgt.solutions',
    'creator': 'KGT Solutions',
})
doc.set_toc([[1, 'What is left', 1], [1, 'Priority order', 2]])
out = BUILD.parent / 'KGT-Orb-Roadmap-Brief.pdf'
doc.save(out, deflate=True, garbage=4)
print(f'{out.name}: {doc.page_count} pages, {out.stat().st_size // 1024} KB')
