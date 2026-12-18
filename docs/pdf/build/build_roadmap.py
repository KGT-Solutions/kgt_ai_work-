#!/usr/bin/env python3
"""Build the Product Specifications & Roadmap PDF. See README.md."""
from brandpdf import build

build({
    'source': 'docs/ROADMAP.md',
    'prefix': 'roadmap',
    # Sections here are short (often one table), so let them run on rather
    # than each starting a page and leaving most of it blank.
    'flow': True,
    'doc_title': 'KGT Orb — Product Specifications & Roadmap',
    'kicker': 'KGT Orb &middot; Product Specification',
    'title_lines': ('Product', 'Specifications', '& Roadmap'),
    'lede': 'Every feature in the platform today, by plan tier; the state of the Orb Console '
            'rebuild; and the eight workstreams that remain, in the order their dependencies '
            'allow them to be built.',
    'meta': [('Document', 'Specifications & Roadmap'), ('Version', '1.1'),
             ('Date', __import__('datetime').date.today().strftime('%d %B %Y')),
             ('Platform', 'ai.kgt.solutions')],
    'contents_sub': 'The feature catalogue by tier, what is shipped but not switched on, where the '
                    'Orb Console rebuild stands, and a dependency-ordered roadmap.',
    'back': {
        'heading': 'Two assistants today.<br>Eight workstreams to go.',
        'body': 'Everything in the catalogue is live in the code and covered by 1,533 passing '
                'tests. The Orb Console is built on every screen and finished on five of thirteen; '
                'what remains there is data wiring, not design. The roadmap is ordered by dependency rather than by date.',
        'cards': [('Platform', 'ai.kgt.solutions'),
                  ('Companion docs', 'Process Flow &middot; Specifications &middot; Commerce Integration'),
                  ('Document', 'Specifications & Roadmap v1.1')],
        'foot': 'KGT Orb &mdash; Product Specifications &amp; Roadmap v1.1'
    }
})
