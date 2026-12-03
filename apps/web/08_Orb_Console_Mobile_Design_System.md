# Orb Console · Mobile Design System

> Source: Figma **"Mobile · Design system"** section — file `apkG81U1gfislOJsKjOmyG`, node `1067:2653` (page *Orb Console · Mobile*). Researched 27 Nov 2026.
> This is the companion to the desktop system in `07_Orb_Console_Design_System.md` (Figma board "Design system · Orb Console").

**How every console screen works on a phone.** It adds layout, sizes and navigation for small screens *on top of* the desktop system. **Colours, pills, wording and page names stay identical to desktop — only the layout changes.** A phone screen never renames a page or a figure.

---

## 1. Principles

| Principle | Rule |
|-----------|------|
| **Same product, smaller window** | Same colour tokens, pills, wording and page names as desktop. A phone never renames a page or a figure. |
| **One column** | Everything stacks in one column, **358 wide**. The card that needs action comes first (*Needs you* before charts). |
| **Thumb first** | The main action sits at the **bottom, 48 tall, full width**. Back and menu sit top-left. |
| **44 or bigger** | Every tap target is **≥ 44 × 44** (Apple HIG). Small chips are 36 with 8 between them (still passes WCAG 2.5.8). |
| **16 for anything you type** | Inputs use **16px text** so iOS Safari doesn't zoom. Reading text is 15; nothing below 11. |
| **Nothing important hidden** | The **four** most-checked pages are always visible in the tab bar; the rest are one tap away in the drawer. |

---

## 2. Breakpoints

One phone breakpoint: **under 600**.

| Width | Layout | Status |
|-------|--------|--------|
| **Under 600** | **Phone.** One column, top bar + tab bar + drawer. Designed at 390, checked at 360 and 430. | Designed on this page |
| **600 – 1023** | **Tablet.** Same top bar and drawer; two columns where a card is 280+ wide; dialogs stay centred (max 520). | Rules only, no screens yet |
| **1024 and up** | **Desktop.** Sidebar 232 + shell (the 1440 screens on the Orb Dashboard page). | Designed |

---

## 3. Phone frame & anatomy (390 × 844, iPhone 14/15)

Long pages are drawn at full height with the top bar at the top and the tab bar at the bottom.

| Band | Height | Notes |
|------|--------|-------|
| Status bar | **47** | Safe area (system-drawn in a browser) |
| Top bar | **56** | Menu / Orb / Search / Notifications (Main) or Back / title / ⋯ (Sub) |
| Content (scrolls) | **651 visible** | The "fold" — first card must answer *"does anything need me?"* |
| Tab bar | **56** | 4 tabs; hidden on Sub pages |
| Home indicator | **34** | Safe area — nothing tappable here |
| Side margins | **16** | Left and right of every page |

- **Safe areas:** in a browser the system draws the status bar/toolbar; in the installed web app (Add to Home Screen) use `env(safe-area-inset-top / bottom)` so nothing sits under them.
- **Fold:** 651px of content is visible between top bar and tab bar on a 390×844 phone.
- **Sub pages** (a conversation, a ticket, an edit form) use the **Sub top bar with Back** and **hide the tab bar**, so the main button can sit at the bottom.
- **Landscape:** same layout, content capped at **600 wide, centred**.

---

## 4. Grid & spacing

**4 columns · 16 margins · 12 gutters.** Spacing comes from the 4-px scale in the Figma variable collection **"Orb Mobile layout"**.

| | Value |
|---|---|
| Columns | 4 × **80.5** at 390 wide (fluid) |
| Margin | **16** left and right (`margin/page`) |
| Gutter | **12** (`space/12`) |
| Stat tiles | 2 per row: 173 + 12 + 173 |
| Full-width card | **358** |

### Spacing tokens

| Token | Value | Use |
|-------|:-----:|-----|
| `margin/page` | 16 | Left and right edge of every page |
| `space/4` | 4 | Text to its sub-line |
| `space/8` | 8 | Icon to label; chip to chip |
| `space/12` | 12 | Between cards; between a label and its field |
| `space/16` | 16 | Card padding; between fields |
| `space/20` | 20 | Content top padding under the top bar |
| `space/24` | 24 | Between page sections; above the tab bar |
| `space/32` | 32 | Before the main button at the end of a form |
| `radius/control · card · sheet` | 10 · 12 · 20 | Buttons/inputs · cards · top corners of sheets & drawer |

---

## 5. Type scale · Console Mobile

14 text styles (`Console Mobile/*`). **Inter**, plus **Montserrat Bold** for page titles only and **JetBrains Mono** for keys — same families as desktop. **Sizes are 2px larger than desktop** (13 → 15 body) because phones are read closer.

| Style | Font | Mobile | Desktop equivalent |
|-------|------|:------:|--------------------|
| Page title | Montserrat Bold | **22 / 28** | Console/Page title 26 |
| Figure | Inter Semi Bold | **28 / 34** | Console/Figure 28 |
| Figure small | Inter Semi Bold | **20 / 26** | Console/Figure small 20 |
| Card title | Inter Semi Bold | **17 / 24** | Console/Card title 16 |
| Body | Inter Regular | **15 / 22** | Console/Body 13 |
| Body strong | Inter Medium | **15 / 22** | Console/Body strong 13 |
| Input | Inter Regular | **16 / 24** | (inputs 13) |
| Button | Inter Medium | **15 / 20** | Console/Body strong 13 |
| Small | Inter Regular | **13 / 18** | Console/Small 12 |
| Small medium | Inter Medium | **13 / 18** | Console/Small medium 12 |
| Small strong | Inter Semi Bold | **13 / 18** | Console/Small strong 12 |
| Micro | Inter Medium | **12 / 16** | Console/Micro 11 |
| Tab label | Inter Medium | **11 / 14** | — (mobile only) |
| Code | JetBrains Mono | **13 / 20** | Console/Code 12 |

---

## 6. Touch targets & control sizes

Desktop controls are 28–38 tall for a mouse. On a phone every control grows to a finger.

| Control | Desktop | Phone | Component |
|---------|---------|-------|-----------|
| Main button | 32 (Default) | **48**, full width, at the bottom | Mobile/Button · Large |
| Button in a card | 32 / 28 | **44** | Mobile/Button · Medium |
| Dense button | 28 | **36** with 8 gap (passes WCAG 2.5.8) | Mobile/Button · Small |
| Icon button | 32 | **44 × 44**, icon 24 | Mobile/Icon button |
| Input & select | 38, text 13 | **48, text 16** | Mobile/Field |
| Table row | 48–56 | List row, **min 56**, whole row taps | Mobile/List row |
| Filter (select) | 28–38 | **Chip 36** in a sideways-scrolling row + Filters sheet | Mobile/Chip |
| Toggle / checkbox | 32×18 / 16 | **48×28 / 22**, inside a 48 row; label taps too | Mobile/Toggle · Mobile/Checkbox |
| Navigation item | 32 | **Tab 97 × 56**; drawer row 44 | Mobile/Tab bar · Mobile/Drawer |

---

## 7. Navigation

Four tabs for the pages people check most; the drawer has **every page in the same order as the desktop sidebar**.

- **Tab bar (4):** **Overview · Conversations · Tickets · Leads & bookings** — the "what happened, who needs me" pages a marketing head checks between meetings. Tickets shows the same count as the sidebar (27).
- **Drawer** (menu button, top-left) → Overview · **Build** (Knowledge, Actions, Branding & theme, Test Orb) · Install · **Results** (Conversations, Tickets, Leads & bookings, Usage) · **Settings** (Team, Email, Integrations, Plan & billing). Clinic switcher on top; name/account at the bottom. The menu shows a **dot** when something inside needs you (e.g. Knowledge "1 outdated").
- **Top bar · Main:** Menu, Orb, Search (replaces ⌘K and "Search conversations"), Notifications. Used on the four tab pages and every drawer page.
- **Top bar · Sub:** Back, page name, optional ⋯. Used for anything that's a side panel or dialog on desktop and needs a full screen on a phone. **The tab bar is hidden here.**
- **Back:** returns to the list with the **same scroll position and filters**. Android back and the iOS edge swipe do the same.
- **"Preview on your site":** the top-bar button moves into the Overview page header as a **Secondary** button.

---

## 8. Patterns · desktop → phone

Use this before drawing a new phone screen.

| Desktop | Phone | Why |
|---------|-------|-----|
| Sidebar 232 | Tab bar (4) + drawer (all) | Keeps main pages visible (NN/g); drawer keeps the sidebar's order and names |
| Two columns 612 + 480 | One column; "needs you" card first, charts after | Phones read top to bottom; action before reporting |
| Card 28 padding, r16 | Card 16 padding, r12, 12 apart | Keeps 326px for content inside a 358 card |
| Table | List rows → detail page (Sub top bar) | Columns don't fit; one value on the right, the rest on the detail page |
| Select filters | Chip row that scrolls sideways + "Filters" sheet | Chips are thumb-sized and show what's applied |
| Side panel 520 | Full-screen sub page with Back | A panel next to a list has no room; Back returns |
| Dialog 400–520 | Bottom sheet: handle, title, ×, buttons stacked full width, main one on top | Reachable with a thumb; same words as desktop |
| Destructive confirm | Still a bottom sheet; destructive button is never the default | Matches desktop rule: undo over confirm where possible |
| Toast (centred pill) | Same pill, centred 16 above the tab bar | Same component; never under a thumb-reach main button |
| Apply / save bar | Sticky bar at the bottom in place of the tab bar | Save stays reachable while you scroll |
| Charts | Full width, fewer axis labels, tap a point for the value | No hover on a phone |
| Hover tooltips, ⌘K | Tap to show; Search icon opens full-screen search | No hover or keyboard shortcut on a phone |
| Banner | Full width inside content, text wraps, button below the text | Same Blocking / Needs you / Info types |
| Signup steps | "Step 2 of 5" + progress bar; main button sticky at the bottom | Same five steps and words as desktop |
| Chat widget preview | Full-screen, as visitors see Orb on a phone | The widget is already full-screen on phones |

---

## 9. Research — what each rule is based on

| Source | What it says | Rule we take |
|--------|--------------|--------------|
| StatCounter, mobile screen sizes (Aug 2026) | Top sizes worldwide: 414×896 13.6%, 360×800 9.3%, 390×844 6.8%, 393×873 5.3%. | Design at **390 × 844**; check every screen at **360** and **430**. |
| Android · window size classes | Compact width < 600 dp covers 99.96% of phones in portrait. | One phone breakpoint: **under 600**. Tablet 600–1023, desktop 1024+. |
| Material Design · layout | 16 dp margins at smallest size; 8 dp grid; margins/gutters 8/16/24/40. | **16 page margin, 12 gutter, spacing in 4-px steps.** |
| Material 3 · type scale | Body large 16, body medium 14, title large 22, label small 11 Medium. | **Page title 22, body 15, tab labels 11 Medium.** |
| Apple HIG | Tappable ≥ 44×44 pt; content inside safe area; body 17, min 11. | **44 min targets; 47 top / 34 bottom safe area; no text under 11.** |
| WCAG 2.2 · 2.5.8 & 2.5.5 | AA: ≥ 24×24 CSS px or spaced; AAA: 44×44. | **Aim for 44 everywhere; 36 chips need 8 gaps to pass AA.** |
| iOS Safari input zoom | Safari zooms when input text < 16px; disabling zoom hurts a11y. | **Inputs 16px. Never set `maximum-scale` / `user-scalable=no`.** |
| NN/g (via Smashing Magazine) | Hidden (hamburger-only) nav is used less and found later; combined patterns win. | **Four visible tabs + a drawer with everything**, not a menu button alone. |
| Hoober (UXmatters, via Toptal) | Wide tables don't work on phones: drop columns or turn rows into cards. | **Tables → list rows with one value on the right; rest on the detail page.** |

---

## 10. How this maps to our codebase

The web app (`apps/web`) implements the Orb UI with Tailwind + `components/orb/*` tokens inside a `.orb-theme` scope. Mapping this system to code:

| System rule | Code today | Status |
|-------------|------------|--------|
| Phone breakpoint **under 600** | We switch mobile→desktop at Tailwind **`lg` (1024)**; 600–1023 (tablet) currently follows the mobile layout. | ⚠️ Mismatch — the system wants phone `<600`, tablet `600–1023` (rules only). Revisit when tablet is tackled. |
| Inputs **48 / 16px** | `Input`/`Select` are `h-12` + `text-[16px]` on mobile, `lg:h-[38px] lg:text-[13px]`. | ✅ Done |
| Main button **48, full-width, bottom** | `Button` sizes `onb`/`onbBack` (48 full-width mobile → compact desktop). | ✅ Done (onboarding) |
| **Signup steps** → "Step X of 5" + bar + sticky CTA | `OrbStepTracker` compact variant + full-width bottom CTA. | ✅ Done |
| Type scale **+2px on mobile** (body 15, title 22…) | We kept the desktop console scale (13/12) on mobile except the step title. | ⬜ Refinement — adopt `Console Mobile/*` sizes if we want exact parity. |
| **Sidebar 232 → tab bar (4) + drawer** | `OrbShell` has a top bar + hamburger **drawer** (full nav), but **no bottom tab bar**. | ⬜ Pending — add the 4-tab bar (Overview · Conversations · Tickets · Leads & bookings). |
| **Table → list rows → detail** | Console tables not yet made responsive. | ⬜ Pending (console screens) |
| **Dialog → bottom sheet** | Knowledge "Write entry" uses a centred `Modal`. | ⬜ Refinement — becomes a bottom sheet on mobile. |
| Spacing/radius tokens (`space/*`, `radius/*`) | Tailwind arbitrary values / default scale. | ⬜ Optional — could formalise as tokens. |
| **Mobile icon set** (Figma "Mobile · Icons", `1060:2537`) | `components/orb/mobileIcons.js` — 45 Lucide-style 24px icons as `<MobileIcon name="…" />`, `currentColor` (recolour per tab state). `MOBILE_ICON_NAMES` lists keys. | ✅ Saved |

See `ORB_RESPONSIVE_TRACKER.md` for per-screen status; **this file is the governing reference** for how any new mobile screen should be built.
