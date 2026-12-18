#!/usr/bin/env python3
"""Build the Commerce Integration PDF. See README.md."""
from brandpdf import build

build({
    'source': 'docs/COMMERCE_INTEGRATION.md',
    'prefix': 'commerce-integration',
    'doc_title': 'KGT AI Hub — Commerce Integration',
    'kicker': 'KGT AI Hub &middot; Engineering Specification',
    'title_lines': ('Commerce', 'Integration', ''),
    'lede': 'How the support bot comes to know who it is talking to and what they bought &mdash; '
            'verified identity, the Shopify and WooCommerce connectors, and the rules that keep '
            'one customer&rsquo;s data away from another.',
    'meta': [('Document', 'Commerce Integration'), ('Version', '1.0'),
             ('Date', __import__('datetime').date.today().strftime('%d %B %Y')),
             ('Platform', 'ai.kgt.solutions')],
    'contents_sub': 'Identity handoff, store connectors, Shopify Partner app registration, and the '
                    'security rules that govern customer data in a conversation.',
    'back': {
        'heading': 'A bot that knows the customer.<br>Without holding their data.',
        'body': 'A signed token from the merchant&rsquo;s own server proves who is typing; a read-only '
                'connector reads their recent orders straight from Shopify or WooCommerce. Nothing is '
                'stored, nothing is cached beyond a minute, and a store outage still leaves a '
                'working support bot.',
        'cards': [('Platform', 'ai.kgt.solutions'),
                  ('Companion docs', 'Process Flow &middot; Specifications &middot; Integration Guide'),
                  ('Document', 'Commerce Integration v1.0')],
        'foot': 'KGT AI Hub &mdash; Commerce Integration v1.0'
    }
})
