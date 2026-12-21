#!/usr/bin/env python3
"""Build the two-page Roadmap Brief: what is left, and in what order.

A fixed two-page layout, not a flowing document: each page is a 297mm box with
overflow hidden, so content can never spill onto a third page. Page 1 is what
remains; page 2 is the priority ladder. Same brand as the long-form PDFs.

Source of every fact: docs/ROADMAP.md. Edit that first, then this.
See README.md for the build command.
"""
import pathlib

BUILD = pathlib.Path(__file__).parent
logo_dark = (BUILD / 'assets' / 'logo-dark-bg.svg').read_text()

CSS = r"""
@page { size: A4; margin: 0; }
*, *::before, *::after { box-sizing: border-box; }
html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; font-family: 'Geist', ui-sans-serif, system-ui, sans-serif; color: #22262F;
       font-feature-settings: 'ss01','cv11'; background: #fff; }
:root {
  --obsidian:#090A0F; --brand:#1364D8; --brand-400:#5596F3; --brand-50:#EEF5FF;
  --green:#22C55E; --green-50:#ECFDF3; --amber-50:#FEF6E7; --amber:#A86A00;
  --fg:#0A0B0F; --fg2:#5A6274; --fg3:#8A92A3; --line:#E3E8F0;
}
.page { position: relative; width: 210mm; height: 297mm; overflow: hidden; page-break-after: always; }
.page:last-child { page-break-after: auto; }

/* ── page 1 hero ─────────────────────────────── */
.hero {
  height: 85mm; padding: 9mm 15mm 0; color: #fff; position: relative;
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
.hero h1 { margin: 6mm 0 0; font-size: 23pt; font-weight: 700; letter-spacing: -.028em; line-height: 1.06; }
.hero h1 em { font-style: normal; color: var(--brand-400); }
.hero p { margin: 3.4mm 0 0; max-width: 150mm; font-size: 9.2pt; line-height: 1.5; color: #B6BECE; }
.facts { display: flex; gap: 0; margin-top: 4.6mm; border-top: 1px solid rgba(255,255,255,.12); }
.facts div { flex: 1; padding: 3mm 4mm 0 0; }
.facts dt { font-size: 6.9pt; letter-spacing: .14em; text-transform: uppercase; color: #6B7385; font-weight: 600; }
.facts dd { margin: 1.4mm 0 0; font-size: 9.4pt; color: #E7E9EE; font-weight: 500; }

/* ── shared ──────────────────────────────────── */
.body { padding: 6mm 15mm 0; }
h2.sec { margin: 0 0 .8mm; font-size: 13pt; font-weight: 700; letter-spacing: -.02em; color: var(--fg); }
h2.sec span { color: var(--brand); }
.sub { margin: 0 0 3mm; font-size: 8.3pt; color: var(--fg2); line-height: 1.45; }

.grid3 { display: flex; gap: 4mm; flex-wrap: wrap; }
.feat { flex: 1 1 calc(33.333% - 2.7mm); border: 1px solid var(--line); border-radius: 2.4mm;
        padding: 3.2mm 3.6mm; background: #fff; border-left: 2.5px solid var(--brand-400); }
.feat h4 { margin: 0 0 1.2mm; font-size: 8.7pt; font-weight: 650; color: var(--fg); line-height: 1.25; }
.feat p { margin: 0; font-size: 7.7pt; line-height: 1.42; color: var(--fg2); }
.feat code { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 7pt; color: var(--brand-700, #0F50B0); }

.risk { display: flex; gap: 4mm; }
.risk .feat { border: 1px solid #F0DFB8; border-left: 2.5px solid #E0A42B; background: var(--amber-50); }
.risk .feat p { color: #6B5520; }

.decide { display: flex; gap: 4mm; }
.decide .feat { border: 1px solid var(--line); border-left: 2.5px solid var(--fg3); background: #FBFCFE; }

/* ── page 2 ladder ───────────────────────────── */
.p2head { padding: 10mm 15mm 0; }
.p2head .kicker { font-size: 7.2pt; font-weight: 600; letter-spacing: .16em; text-transform: uppercase; color: var(--brand); }
.p2head h2 { margin: 2.4mm 0 0; font-size: 19pt; font-weight: 700; letter-spacing: -.024em; color: var(--fg); }
.p2head p { margin: 2.4mm 0 0; font-size: 8.4pt; line-height: 1.5; color: var(--fg2); max-width: 162mm; }

.ladder { margin-top: 4.5mm; }
.row { display: flex; gap: 4mm; align-items: flex-start; padding: 2.4mm 0; border-top: 1px solid var(--line); }
.row:last-child { border-bottom: 1px solid var(--line); }
.ph { flex: 0 0 13mm; display: flex; align-items: center; justify-content: center; width: 7.4mm; height: 7.4mm;
      border-radius: 50%; background: var(--brand); color: #fff; font-size: 8.6pt; font-weight: 700; margin-top: .4mm; }
.row.flight .ph { background: var(--green); }
.row.dim .ph { background: #AFB7C6; }
.rtext { flex: 1; }
.rtext h4 { margin: 0 0 1.1mm; font-size: 9.6pt; font-weight: 650; color: var(--fg); letter-spacing: -.01em; }
.rtext h4 .tag { font-size: 7.2pt; font-weight: 600; letter-spacing: .1em; text-transform: uppercase;
                 color: var(--green); margin-left: 2mm; }
.rtext p { margin: 0; font-size: 8.1pt; line-height: 1.45; color: var(--fg2); }
.rtext code { font-family: 'Geist Mono', ui-monospace, monospace; font-size: 7.4pt; color: #0F50B0; }
.meta { flex: 0 0 34mm; text-align: right; padding-top: .4mm; }
.size { display: inline-block; padding: .5mm 2.4mm; border-radius: 1.4mm; font-size: 7.6pt; font-weight: 700; }
.size.S { background: var(--green-50); color: #15803D; }
.size.M { background: var(--brand-50); color: #0F50B0; }
.size.L { background: #FEECEC; color: #C02626; }
.dep { display: block; margin-top: 1.4mm; font-size: 7.3pt; color: var(--fg3); line-height: 1.35; }

.why { margin-top: 5mm; border: 1px solid var(--line); border-radius: 2.6mm; background: #FBFCFE;
       padding: 4mm 4.5mm 3.2mm; }
.why .theme { font-size: 7.3pt; font-weight: 700; letter-spacing: .12em; text-transform: uppercase;
              color: var(--brand); margin: 0 0 2.4mm; }
.why .item { margin-bottom: 1.9mm; padding-left: 3.4mm; position: relative; font-size: 8.1pt;
             line-height: 1.42; color: var(--fg2); }
.why .item::before { content: ''; position: absolute; left: 0; top: 1.5mm; width: 1.4mm; height: 1.4mm;
                     border-radius: 50%; background: var(--brand-400); }
.why .item b { color: var(--fg); font-weight: 650; }

.note { margin: 3.2mm 0 0; font-size: 7pt; color: var(--fg3); line-height: 1.45; }
.foot {
  position: absolute; left: 0; right: 0; bottom: 0; height: 30mm; padding: 7mm 15mm 0;
  background: var(--obsidian); color: #fff; display: flex; justify-content: space-between; align-items: flex-start;
}
.foot svg { width: 32mm; height: auto; }
.foot .c { text-align: right; font-size: 8.4pt; line-height: 1.6; color: #A0A8B8; }
.foot .c b { color: #fff; font-weight: 600; }
.foot .c span { color: var(--brand-400); }
"""

# ── page 1: what is left ──────────────────────────────────────────────
CONSOLE = [
    ("Four pages, no API at all",
     "Actions, Leads, Usage and Email render from hardcoded <code>DATA</code>. Leads and Usage are the "
     "cheapest to finish — <code>listLeads</code> and <code>getUsage</code> already exist."),
    ("Overview — one card of seven",
     "Only the traffic heatmap is live. Six cards were commented out in Sprint 1 rather than deleted. "
     "The single largest wiring job on the branch."),
    ("Three pages partly wired",
     "Knowledge, Install and Conversations. Conversations still defaults to a dummy mode over hardcoded "
     "data; only Knowledge and Overview still owe a mobile pass."),
    ("Tickets — one tab dropped",
     "Real tickets now, reached by deleting the mock Unanswered tab rather than wiring it. "
     "<code>UnansweredDetail.js</code> sits unused. Needs a grouping model decided."),
    ("Five items blocked on the API",
     "Document type and page count, a chat <code>noMatch</code> flag, scan undo, OTP attempts-left and "
     "retry-after, and a session from <code>resetPassword</code>. None blocks a merge."),
    ("Two nav entries lead nowhere",
     "Team and Plan &amp; billing are in the sidebar with no page behind them. They are the UI halves of "
     "Phase 1 and Phase 2, so their screens land there."),
]

RISK = [
    ("CRM push is off by default",
     "<code>CRM_SYNC_ENABLED</code> gates both Zoho and HubSpot. A company can connect its CRM, see it "
     "connected, and have no lead pushed."),
    ("The weekly re-crawl never runs",
     "<code>KNOWLEDGE_SYNC_ENABLED</code> is off, so sitemap sync works on demand only and knowledge "
     "silently drifts from the website."),
    ("Helpdesk sync is live and untested",
     "It defaults on. HubSpot and the helpdesk connectors carry no automated tests; Zoho CRM has five "
     "dedicated files. Cheap to close, and it should precede new integration work."),
]

DECIDE = [
    ("When does the legacy console retire?",
     "Both ship today. Until <code>/dashboard/*</code> goes, every initiative from Phase 1 on is built "
     "twice or built only in Orb."),
    ("Does email stay mandatory?",
     "The lead dedupe key is <code>(tenant, bot, session, email)</code> and the visitor confirmation needs "
     "an address. An intake preset that drops email breaks both."),
    ("Does manual plan override survive?",
     "Today KGT grants a subscription by flipping three switches by hand. Billing replaces that, so the "
     "admin tab becomes a view of a plan."),
]

# ── page 2: the ladder ────────────────────────────────────────────────
LADDER = [
    ("0", "Orb Console completion", "M", "—", "flight", "In flight",
     "Data wiring, not design: every screen is built and five of thirteen are finished. It does "
     "<b>not</b> block the others — the mock pages wire to endpoints that already exist."),
    ("1", "Team Access &amp; Section Permissions", "M", "—", "", "",
     "First, because five of the other seven assume a permission model exists. "
     "<code>TenantUser</code> already carries hashed passwords, so this is a role layer over an "
     "existing account model."),
    ("2", "Prepaid &amp; Postpaid Billing", "L", "Phase 1", "", "",
     "The first money in the product, so most of it is new. Two hooks exist: "
     "<code>monthlyTokenBudget</code> becomes the spend ceiling, and the three entitlement switches "
     "stop being manual."),
    ("2", "Custom Intake Forms", "M", "Phase 1", "", "",
     "Must <b>finish before Phase 3</b>: lead scoring and the funnel both read fields the form "
     "defines. Smaller than it sounds — the widget already renders from a field list."),
    ("3", "Analytics Dashboard", "S", "Phase 1", "", "",
     "The cheapest of the eight. Busy hours, volume, cost and the unanswered set are already "
     "computed; only the funnel definition and a digest mailer are new."),
    ("3", "Lead Scoring &amp; Auto-Assignment", "M", "Phases 1, 2", "", "",
     "Scoring inputs are already captured — buying intent, engagement depth, the visitor's stated "
     "requirement. Wait for intake forms or it gets rewritten."),
    ("4", "WhatsApp Notifications &amp; Approvals", "M", "Phase 1", "", "",
     "Outbound fits the existing event fan-out, so WhatsApp becomes a third channel beside email and "
     "webhooks. Inbound is new: Meta webhook, templates, action tokens."),
    ("5", "Customer Data Connection", "L", "Own track", "", "",
     "Already specified in <code>COMMERCE_INTEGRATION.md</code> — start there. Widest security "
     "surface of the eight: it puts a third party's customers into a conversation."),
    ("6", "AI Voice Calling", "L", "Phase 1; 2 for wallet", "dim", "",
     "The only one that adds a channel rather than a screen. The grounded voice loop and minute "
     "metering exist; telephony, mid-call bot switching and billing-grade metering do not."),
]

WHY = [
    ("Team Access comes first", "billing, WhatsApp, lead assignment, intake-form privacy and voice-call "
     "access all assume it. Building any of them first means a half-permission model inside each, then "
     "unpicking it."),
    ("Intake forms gate Phase 3", "scoring built on today's four fixed form fields is rewritten the day a "
     "tenant adds a fifth."),
    ("Settle the cutover before Phase 1", "it is the cheaper order, and it is a product decision rather "
     "than an engineering one."),
]


def feat(items, extra=''):
    return ''.join(f'<div class="feat">{extra}<h4>{t}</h4><p>{d}</p></div>' for t, d in items)


def rows():
    out = []
    for ph, name, size, dep, cls, tag, text in LADDER:
        tag_html = f'<span class="tag">{tag}</span>' if tag else ''
        out.append(
            f'<div class="row {cls}"><div class="ph">{ph}</div>'
            f'<div class="rtext"><h4>{name}{tag_html}</h4><p>{text}</p></div>'
            f'<div class="meta"><span class="size {size}">Size {size}</span>'
            f'<span class="dep">{dep}</span></div></div>')
    return ''.join(out)


HTML = f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>KGT Orb — Roadmap Brief</title>
<link rel="stylesheet" href="assets/fonts.css">
<style>{CSS}</style></head><body>

<!-- ════════ PAGE 1 ════════ -->
<section class="page">
  <div class="hero">
    <div class="hero-top">{logo_dark}<span class="hero-tag">Roadmap brief</span></div>
    <h1>What is left,<br>and in <em>what order</em>.</h1>
    <p>The platform is shipped and covered by 1,533 passing tests. What remains is one front-end
       rebuild in flight and eight product initiatives not yet started. This is the two-page version
       of the Product Specifications &amp; Roadmap.</p>
    <div class="facts">
      <div><dt>Platform</dt><dd>Shipped &middot; 1,533 tests</dd></div>
      <div><dt>Orb Console</dt><dd>5 of 13 pages done</dd></div>
      <div><dt>Initiatives left</dt><dd>Eight</dd></div>
      <div><dt>Sequenced by</dt><dd>Dependency, not date</dd></div>
    </div>
  </div>

  <div class="body">
    <h2 class="sec">Phase 0 &mdash; <span>the Orb Console</span></h2>
    <p class="sub">The rebuild on branch <code>ui-integration</code>: 28 commits, 156 files, +9,160 lines,
       building clean. Both consoles ship side by side, so the branch is additive and safe to merge
       before every page is finished.</p>
    <div class="grid3">{feat(CONSOLE)}</div>

    <h2 class="sec" style="margin-top:5mm">Carrying risk <span>right now</span></h2>
    <p class="sub">Not roadmap items &mdash; built, shipped, and either switched off or unverified.</p>
    <div class="risk">{feat(RISK)}</div>

    <h2 class="sec" style="margin-top:5mm">Decide before <span>Phase 1 starts</span></h2>
    <p class="sub">Three product decisions that change what gets built, not how it gets built.</p>
    <div class="decide">{feat(DECIDE)}</div>
  </div>
</section>

<!-- ════════ PAGE 2 ════════ -->
<section class="page">
  <div class="p2head">
    <div class="kicker">Roadmap &middot; priority order</div>
    <h2>Nine workstreams, in dependency order</h2>
    <p>Ordered by what each one needs, not by date. Phase numbers are sequence, not schedule; two
       initiatives share Phase 2 and two share Phase 3 because nothing forces them apart.</p>
  </div>
  <div class="body" style="padding-top:0">
    <div class="ladder">{rows()}</div>

    <div class="why">
      <div class="theme">What drives the order</div>
      {''.join(f'<div class="item"><b>{t}</b> &mdash; {d}</div>' for t, d in WHY)}
    </div>

    <div class="note">Every fact here is drawn from docs/ROADMAP.md, verified against the code rather than
     against earlier documentation. Platform facts describe commit d6980d8; front-end facts describe
     branch ui-integration at b9210e1. Sizes are relative and for sequencing only &mdash; they are not estimates, and no dates are assumed, because none have been agreed.</div>
  </div>

  <div class="foot">
    {logo_dark}
    <div class="c">
      <b>Full detail: Product Specifications &amp; Roadmap.</b><br>
      <span>ai.kgt.solutions</span> &nbsp;&middot;&nbsp; docs/ROADMAP.md
    </div>
  </div>
</section>
</body></html>
"""

out = BUILD / 'roadmap-brief.html'
out.write_text(HTML)
print(f'wrote {out.name} ({len(CONSOLE)} console items, {len(LADDER)} workstreams)')
