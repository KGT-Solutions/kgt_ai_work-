#!/usr/bin/env python3
"""Stamp metadata on the Orb two-pager and publish it to docs/pdf/."""
import fitz, pathlib

BUILD = pathlib.Path(__file__).parent
doc = fitz.open(BUILD / 'two-pager.pdf')
doc.set_metadata({
    'title': 'Orb — Product Overview',
    'author': 'KGT Solutions',
    'subject': 'Orb: AI assistants for your website, trained only on your own content. '
               'What Orb does today and what is being added next.',
    'keywords': 'Orb, KGT Solutions, AI assistant, sales bot, support bot, ai.kgt.solutions',
    'creator': 'KGT Solutions',
})
doc.set_toc([[1, 'Orb — what it is', 1], [1, 'Features and roadmap', 2]])
out = BUILD.parent / 'Orb-Product-Overview.pdf'
doc.save(out, deflate=True, garbage=4)
print(f'{out.name}: {doc.page_count} pages, {out.stat().st_size // 1024} KB')
