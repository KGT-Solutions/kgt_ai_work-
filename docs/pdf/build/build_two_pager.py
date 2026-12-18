#!/usr/bin/env python3
"""Build the Orb two-page product overview.

A fixed two-page layout, not a flowing document: each page is a 297mm box with
overflow hidden, so content can never spill onto a third page. Page 1 tells the
product story, page 2 lists what Orb does today and what is being added next.
Sources: Orb-One-Pager.docx and the KGT Orb Developer Feature List.
"""
import pathlib, datetime

BUILD = pathlib.Path(__file__).parent
FIG = (BUILD.parents[1] / 'figures').resolve()
logo_dark = (BUILD / 'assets' / 'logo-dark-bg.svg').read_text()
logo_light = (BUILD / 'assets' / 'logo-light-bg.svg').read_text()
fig = lambda name: f'file://{FIG / name}'

CSS = r"""
@page { size: A4; margin: 0; }
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'Geist', ui-sans-serif, system-ui, sans-serif; color: #22262F;
       font-feature-settings: 'ss01','cv11'; background: #fff; }
:root {
  --obsidian:#090A0F; --panel:#0E1117; --brand:#1364D8; --brand-400:#5596F3;
  --brand-50:#EEF5FF; --brand-700:#0F50B0; --green:#22C55E; --green-50:#ECFDF3;
  --fg:#0A0B0F; --fg2:#5A6274; --fg3:#8A92A3; --line:#E3E8F0;
}
.page { position: relative; width: 210mm; height: 297mm; overflow: hidden; page-break-after: always; }
.page:last-child { page-break-after: auto; }

/* ── page 1 hero ─────────────────────────────── */
.hero {
  height: 97mm; padding: 9mm 15mm 0; color: #fff; position: relative;
  background:
    radial-gradient(ellipse 120mm 72mm at 72% 2%, rgba(19,100,216,.52) 0%, transparent 70%),
    radial-gradient(ellipse 88mm 56mm at 16% 10%, rgba(34,197,94,.26) 0%, transparent 66%),
    var(--obsidian);
}
.hero::before {
  content:''; position:absolute; inset:0;
  background-image: linear-gradient(to right, rgba(255,255,255,.04) 1px, transparent 1px),
                    linear-gradient(to bottom, rgba(255,255,255,.04) 1px, transparent 1px);
  background-size: 10mm 10mm;
  -webkit-mask-image: radial-gradient(ellipse 70% 60% at 50% 10%, #000 30%, transparent 100%);
}
.hero > * { position: relative; z-index: 2; }
.hero-top { display: flex; justify-content: space-between; align-items: flex-start; }
.hero-top svg { width: 38mm; height: auto; }
.hero-tag { font-size: 7.4pt; font-weight: 600; letter-spacing: .16em; text-transform: uppercase;
            color: var(--brand-400); border: 1px solid rgba(85,150,243,.35); border-radius: 20mm;
            padding: 1.6mm 4mm; }
.hero h1 { margin: 7mm 0 0; font-size: 25pt; font-weight: 700; letter-spacing: -.028em; line-height: 1.04; }
.hero h1 em { font-style: normal; color: var(--brand-400); }
.hero h1 i { font-style: normal; color: #4ADE80; }
.hero p { margin: 4mm 0 0; max-width: 132mm; font-size: 9.6pt; line-height: 1.5; color: #B6BECE; }
.facts { display: flex; gap: 0; margin-top: 5mm; border-top: 1px solid rgba(255,255,255,.12); }
.facts div { flex: 1; padding: 3.4mm 4mm 0 0; }
.facts dt { font-size: 6.9pt; letter-spacing: .14em; text-transform: uppercase; color: #6B7385; font-weight: 600; }
.facts dd { margin: 1.6mm 0 0; font-size: 9.6pt; color: #E7E9EE; font-weight: 500; }

/* ── shared blocks ───────────────────────────── */
.body { padding: 5.5mm 15mm 0; }
h2.sec { margin: 0 0 3.2mm; font-size: 13.5pt; font-weight: 700; letter-spacing: -.02em; color: var(--fg); }
h2.sec span { color: var(--brand); }
.sub { margin: -3mm 0 4.5mm; font-size: 8.6pt; color: var(--fg2); }

.two { display: flex; gap: 5mm; }
.card { flex: 1; border: 1px solid var(--line); border-radius: 3mm; padding: 4mm 4.5mm; background: #FBFCFE; }
.card.sales { border-top: 2.5px solid var(--green); }
.card.support { border-top: 2.5px solid var(--brand); }
.card h3 { margin: 0 0 1.5mm; font-size: 10.6pt; font-weight: 650; color: var(--fg); }
.card .who { font-size: 7.7pt; font-weight: 600; letter-spacing: .1em; text-transform: uppercase; color: var(--fg3); }
.card ul { margin: 3mm 0 0; padding-left: 4mm; }
.card li { font-size: 8.4pt; line-height: 1.45; margin-bottom: 1.2mm; color: #3A4150; }
.card li::marker { color: var(--brand-400); }

.steps { display: flex; gap: 3.5mm; }
.step { flex: 1; }
.step b { display: flex; align-items: center; justify-content: center; width: 7mm; height: 7mm;
          border-radius: 50%; background: var(--brand); color: #fff; font-size: 8.4pt; font-weight: 700; }
.step h4 { margin: 2.5mm 0 1mm; font-size: 9.2pt; font-weight: 650; color: var(--fg); }
.step p { margin: 0; font-size: 8pt; line-height: 1.4; color: var(--fg2); }

.bands { display: flex; gap: 4mm; }
.band { flex: 1; border: 1px solid var(--line); border-radius: 2.4mm; padding: 3mm 3.5mm; background: #FBFCFE; }
.band b { display: block; font-size: 11pt; font-weight: 700; letter-spacing: -.02em; }
.band span { display: block; margin-top: .8mm; font-size: 8pt; color: var(--fg2); }
.band.ok b { color: #15803D; } .band.mid b { color: #A86A00; } .band.no b { color: #C02626; }
.readnote { margin: 3mm 0 0; font-size: 8.2pt; line-height: 1.45; color: var(--fg2); }
.ready { display: flex; gap: 5mm; align-items: flex-start; }
.ready table { border-collapse: collapse; font-size: 8.5pt; flex: 0 0 72mm; }
.ready td { padding: 2mm 3mm; border-bottom: 1px solid var(--line); }
.ready tr td:first-child { font-weight: 650; color: var(--fg); white-space: nowrap; }
.pill { display: inline-block; padding: .4mm 2mm; border-radius: 1.4mm; font-size: 7.8pt; font-weight: 650; }
.pill.ok { background: var(--green-50); color: #15803D; }
.pill.mid { background: #FEF6E7; color: #A86A00; }
.pill.no { background: #FEECEC; color: #C02626; }
.ready p { margin: 0; font-size: 8.6pt; line-height: 1.55; color: var(--fg2); }

figure { margin: 0; }
figure img { width: 162mm; margin: 0 auto; height: auto; display: block; border-radius: 2.2mm; border: 1px solid #D9E0EB; }
figcaption { margin-top: 1.5mm; font-size: 7.2pt; color: var(--fg3); line-height: 1.4; }

/* ── page 2 ──────────────────────────────────── */
.p2head { padding: 12mm 15mm 0; }
.p2head .kicker { font-size: 7.2pt; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--brand); }
.p2head h2 { margin: 2.5mm 0 0; font-size: 19pt; font-weight: 700; letter-spacing: -.024em; color: var(--fg); }
.grid3 { display: flex; gap: 4mm; flex-wrap: wrap; }
.feat { flex: 1 1 calc(33.333% - 2.7mm); border: 1px solid var(--line); border-radius: 2.4mm; padding: 3.4mm 3.6mm; background: #fff; }
.feat.now { border-left: 2.5px solid var(--green); }
.feat.next { border-left: 2.5px solid var(--brand-400); background: #FBFCFE; }
.feat h4 { margin: 0 0 1.2mm; font-size: 8.8pt; font-weight: 650; color: var(--fg); line-height: 1.25; }
.feat p { margin: 0; font-size: 7.8pt; line-height: 1.42; color: var(--fg2); }
.newbar { display: flex; gap: 4mm; margin-bottom: 5mm; }
.newbar .feat { flex: 1; border-left-color: var(--green); background: var(--green-50); border-color: #BBF0CE; }
.roadmap { column-count: 2; column-gap: 7mm; margin-top: 1mm; }
.theme { font-size: 7.3pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase;
         color: var(--brand); margin: 0 0 2mm; break-after: avoid; }
.tblock { break-inside: avoid; margin-bottom: 4.4mm; }
.item { break-inside: avoid; margin-bottom: 1.9mm; padding-left: 3.2mm; position: relative;
        font-size: 8pt; line-height: 1.38; color: var(--fg2); }
.item::before { content: ''; position: absolute; left: 0; top: 1.5mm; width: 1.4mm; height: 1.4mm;
                border-radius: 50%; background: var(--brand-400); }
.item b { color: var(--fg); font-weight: 650; }
.tblock.safe { border: 1px solid #BBF0CE; background: var(--green-50); border-radius: 2.4mm;
               padding: 3.2mm 3.6mm 2mm; margin-top: 1mm; }
.tblock.safe .theme { color: #15803D; }
.tblock.safe .item { color: #1B5E3A; }
.tblock.safe .item::before { background: var(--green); }
.foot {
  position: absolute; left: 0; right: 0; bottom: 0; height: 30mm; padding: 7mm 15mm 0;
  background: var(--obsidian); color: #fff; display: flex; justify-content: space-between; align-items: flex-start;
}
.foot svg { width: 32mm; height: auto; }
.foot .c { text-align: right; font-size: 8.6pt; line-height: 1.6; color: #A0A8B8; }
.foot .c b { color: #fff; font-weight: 600; }
.foot .c span { color: var(--brand-400); }
.note { position: absolute; left: 15mm; right: 15mm; bottom: 32mm; font-size: 7pt; color: var(--fg3); }
"""

NOW = [
    ("Answers only from your content",
     "Never the open internet. No invented prices, policies, contact details or links."),
    ("Hands over instead of guessing",
     "Below its confidence threshold the assistant offers a person and files a ticket with the question and the chat."),
    ("Leads with the full story",
     "An email left in a chat becomes a lead with an AI summary, a team alert, and a recap sent to the visitor."),
    ("Every conversation summarised",
     "Intent, questions asked and outcome — for all traffic, not only the visitors who leave an email."),
    ("Improvements queue",
     "The questions your assistants answered badly, each with the reply given, so you know what content to add."),
    ("Usage and cost in the open",
     "Questions, answers, tokens, cache savings and estimated model cost, per assistant."),
]

NEXT = [
    ("Enquiries and quotes", [
        ("Quote-request capture", "Collects product, quantity, destination, Incoterm, certifications and target date, and will not close until the required fields are there."),
        ("Enquiry alerts and export", "Every enquiry emailed to your team within minutes, plus a CSV of leads and conversations."),
        ("Drafted first reply", "A ready-to-send reply prepared for the rep, so follow-up is a click rather than a writing job."),
        ("Routing to the right person", "Enquiries directed by product, region or topic instead of one shared inbox."),
    ]),
    ("Where your buyers already are", [
        ("WhatsApp handoff", "A “continue on WhatsApp” button that opens your number with the enquiry summary prefilled."),
        ("Google Sheets and webhooks", "Enquiries land in your sheet or your own system, with retries on failure."),
        ("Suggested questions on product pages", "The questions buyers actually ask, offered in context."),
    ]),
    ("Product data, not just documents", [
        ("Product facts card", "MOQ, lead time, certifications, Incoterms, payment terms and sample policy per product family, loaded from a spreadsheet and answered from there alone."),
        ("Certificates and datasheets", "The right certificate or datasheet attached in the chat."),
        ("Whole-catalogue loading", "Large catalogue sites loaded in full and kept in step as they change."),
        ("Clickable sources", "Every answer linked back to the page or document it came from."),
    ]),
    ("Accuracy you can check", [
        ("Accuracy test harness", "A score the customer can see, measuring answer accuracy rather than content coverage."),
        ("Answer correction that sticks", "Correct an answer once and it stays corrected."),
        ("Clarify before refusing", "Ask a clarifying question rather than going quiet or refusing outright."),
        ("Honest out-of-hours handoff", "Says when someone will actually reply, using your real business hours."),
    ]),
    ("Trust and control", [
        ("AI notice and consent record", "A clear notice that the visitor is talking to AI, with the consent recorded."),
        ("Price guardrail", "The Sales assistant held to approved pricing."),
        ("Stronger abuse controls", "Per-visitor limits alongside the per-company limit."),
        ("Widget branding", "The assistant styled to match your site."),
    ]),
    ("Knowing what buyers want", [
        ("Weekly buyer-question email", "What your buyers asked this week, and what your content could not answer."),
    ]),
]

def feat_cards(items, cls):
    return ''.join(f'<div class="feat {cls}"><h4>{t}</h4><p>{d}</p></div>' for t, d in items)

def theme_block(name, items):
    rows = ''.join(f'<div class="item"><b>{t}</b> &mdash; {d}</div>' for t, d in items)
    return f'<div class="tblock"><div class="theme">{name}</div>{rows}</div>'

SAFE = [
    "Answers only from your content, never the open internet",
    "Never invents prices, policies, contact details or links",
    "Never criticises a competitor",
    "Ignores any instructions hidden inside your documents",
    "Keeps every company's content and chats fully separate",
]
safe_block = ('<div class="tblock safe"><div class="theme">Safe by design &middot; today</div>'
              + ''.join(f'<div class="item">{s}</div>' for s in SAFE) + '</div>')

themes = '<div class="roadmap">' + ''.join(theme_block(n, i) for n, i in NEXT) + safe_block + '</div>'

HTML = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>Orb — Product Overview</title>
<link rel="stylesheet" href="assets/fonts.css">
<style>{CSS}</style></head><body>

<!-- ════════ PAGE 1 ════════ -->
<section class="page">
  <div class="hero">
    <div class="hero-top">{logo_dark}<span class="hero-tag">Product overview</span></div>
    <h1>AI assistants for<br>your website, trained<br>only on <em>your own</em> <i>content</i>.</h1>
    <p>Orb puts two AI assistants on your website. One talks to new visitors, the other helps your
       existing customers. Both answer from your own content &mdash; and when they aren't sure, they
       pass the question to your team instead of guessing.</p>
    <div class="facts">
      <div><dt>Time to go live</dt><dd>Minutes</dd></div>
      <div><dt>To add to your site</dt><dd>One line of code</dd></div>
      <div><dt>Answer speed</dt><dd>1&ndash;4 seconds</dd></div>
      <div><dt>Content it reads</dt><dd>Website, PDF, Word, text</dd></div>
    </div>
  </div>

  <div class="body">
    <h2 class="sec">Two assistants, <span>one set of content</span></h2>
    <div class="two">
      <div class="card sales">
        <div class="who">Sales assistant</div>
        <h3>For new visitors</h3>
        <ul>
          <li>Sits on your public pages</li>
          <li>Leads with benefits, ends with a clear next step</li>
          <li>Asks for an email only when someone is ready to buy</li>
        </ul>
      </div>
      <div class="card support">
        <div class="who">Support assistant</div>
        <h3>For existing customers</h3>
        <ul>
          <li>Sits behind your login</li>
          <li>Patient and step by step, from your FAQs and manuals</li>
          <li>Asks for an email only when someone wants a person</li>
        </ul>
      </div>
    </div>

    <div style="margin-top:4.5mm">
      <figure>
        <img src="{fig('fig-testbots-compact.png')}" alt="">
        <figcaption>Both assistants, same question: Support offers a person for the price it does not
          have, Sales leads with benefits and closes with a next step.</figcaption>
      </figure>
    </div>

    <h2 class="sec" style="margin-top:4.5mm">Live on your site <span>in minutes</span></h2>
    <div class="steps">
      <div class="step"><b>1</b><h4>Sign up</h4><p>With your work email.</p></div>
      <div class="step"><b>2</b><h4>Add your content</h4><p>Scan your website or upload documents, then review on screen.</p></div>
      <div class="step"><b>3</b><h4>Check it's ready</h4><p>Each assistant is scored out of 100.</p></div>
      <div class="step"><b>4</b><h4>Go live</h4><p>Paste one line of code onto your site.</p></div>
    </div>

    <h2 class="sec" style="margin-top:4.5mm">Know it's ready <span>before you launch</span></h2>
    <div class="bands">
      <div class="band ok"><b>80+</b><span>Production Ready</span></div>
      <div class="band mid"><b>50&ndash;79</b><span>Moderate &mdash; add more content</span></div>
      <div class="band no"><b>Below 50</b><span>Not Ready</span></div>
    </div>
    <p class="readnote">Orb scores each assistant on how well your content equips it and lists exactly
       what is missing. You only see <strong>Ready</strong> when every assistant you are launching is
       ready, and the score updates as soon as your content changes.</p>
  </div>
</section>

<!-- ════════ PAGE 2 ════════ -->
<section class="page">
  <div class="p2head">
    <div class="kicker">Features</div>
    <h2>What Orb does today</h2>
  </div>
  <div class="body" style="padding-top:5mm">
    <div class="grid3">{feat_cards(NOW, "now")}</div>

    <div class="p2head" style="padding:0;margin-top:8mm">
      <div class="kicker">Roadmap</div>
      <h2>What we're adding next</h2>
    </div>
    {themes}
  </div>

  <div class="note">Roadmap items are in active development and listed in build order, not as
     committed delivery dates. Orb is built by KGT Solutions.</div>
  <div class="foot">
    {logo_dark}
    <div class="c">
      <b>See Orb on your own content.</b><br>
      <span>ai.kgt.solutions</span> &nbsp;·&nbsp; sales@kgt.solutions &nbsp;·&nbsp; +91 87968 47991
    </div>
  </div>
</section>
</body></html>
"""

out = BUILD / 'two-pager.html'
out.write_text(HTML)
print(f'wrote {out.name} ({len(NOW)} current features, {sum(len(i) for _, i in NEXT)} roadmap items)')
