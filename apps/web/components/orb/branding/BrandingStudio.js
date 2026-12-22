import { useCallback, useEffect, useRef, useState } from 'react';
import { Card, Button, Field, Input, Checkbox, Pill, Toast, cx } from '..';
import { useSession } from '../../shell/DashboardShell';
import { BASE_URL } from '../../../lib/api';

// Orb Bot Branding & Theme studio — an Orb-design translation of the dashboard
// BrandingStudio. Reads the brand kit (ws.getBranding), lets the owner set a bot
// name, logo and brand colour, rescan their site, toggle the "Powered by" strip,
// and apply one of the three generated widget designs (ws.selectTheme). The mock
// chat paints a theme the same way the live widget does. The server removes a
// logo's background on save, so the local preview just shows the raw file.

const SOURCE_LABEL = { website: 'From your website', manual: 'Edited by you', fallback: 'Default palette' };
const HEADER_LABEL = { minimal: 'Clean header', glass: 'Glass header', solid: 'Solid header', gradient: 'Gradient header' };
const LOGO_SOURCE_LABEL = { upload: 'Uploaded by you', link: 'From your website or a link' };
const AI_NOTICE = 'You are chatting with an AI assistant';
const POWERED_BY = 'Powered by KGT Orb';
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const MAX_BOT_NAME = 40;
const LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function rgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

// How the mock widget's header is painted (mirrors the live widget / dashboard).
function headerLook(t) {
  let look;
  if (t.headerStyle === 'solid' || t.headerStyle === 'gradient') {
    look = {
      bg: t.headerStyle === 'gradient' ? `linear-gradient(135deg, ${t.primaryColor}, ${t.accentColor})` : t.primaryColor,
      text: t.onPrimaryColor, muted: rgba(t.onPrimaryColor, 0.75), border: 'transparent', chip: rgba(t.onPrimaryColor, 0.18)
    };
  } else if (t.headerStyle === 'glass') {
    look = { bg: rgba(t.primaryColor, 0.1), text: t.textColor, muted: rgba(t.textColor, 0.6), border: rgba(t.primaryColor, 0.18), chip: rgba(t.primaryColor, 0.12) };
  } else {
    look = { bg: t.backgroundColor, text: t.textColor, muted: '#64748b', border: '#e2e8f0', chip: '#f1f5f9' };
  }
  return HEX_RE.test(t.headerMutedColor || '') ? { ...look, muted: t.headerMutedColor } : look;
}

const resolveLogo = (url) => (typeof url === 'string' && url.startsWith('/api/v1/public/brand-assets/') ? `${BASE_URL}${url}` : url || null);
const hostOf = (url) => { try { return new URL(url).hostname; } catch { return null; } };
const formatDate = (v) => { const d = new Date(v); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; };

// Logo in the widget header slot — the artwork contained, or the initial.
function BrandMark({ logoUrl, name, size = 30, ink = '#0f172a', chip = '#f1f5f9' }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => { setFailed(false); }, [logoUrl]);
  if (logoUrl && !failed) {
    return (
      <span style={{ display: 'inline-flex', alignItems: 'center', height: size, maxWidth: 120, overflow: 'hidden', flexShrink: 0 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" referrerPolicy="no-referrer" draggable={false} onError={() => setFailed(true)}
          style={{ display: 'block', height: '100%', width: 'auto', maxWidth: '100%', objectFit: 'contain' }} />
      </span>
    );
  }
  return (
    <span style={{ width: size, height: size, borderRadius: '50%', background: chip, color: ink, flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: size * 0.48, fontWeight: 700 }}>
      {String(name || '?').trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}

function MockBubble({ theme, side, children }) {
  const user = side === 'user';
  return (
    <div style={{
      alignSelf: user ? 'flex-end' : 'flex-start', maxWidth: '82%', padding: '7px 10px',
      borderRadius: theme.borderRadius, fontSize: 12, lineHeight: 1.4,
      background: user ? theme.primaryColor : theme.botBubbleColor, color: user ? theme.onPrimaryColor : theme.textColor
    }}>{children}</div>
  );
}

function Swatch({ color, label }) {
  return <span title={`${label} · ${color}`} className="inline-block size-5 rounded-full ring-1 ring-orb-hairline" style={{ backgroundColor: color }} />;
}

function ThemeCard({ theme, companyName, title, logoUrl, showBranding, live, applying, disabled, onApply }) {
  const head = headerLook(theme);
  return (
    <Card className={cx('flex flex-col overflow-hidden', live && 'ring-2 ring-orb-ink')} bodyClassName="flex flex-1 flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="orb-body-strong text-orb-ink">{theme.themeName}</h3>
          <p className="mt-0.5 orb-small text-orb-secondary">{theme.description}</p>
        </div>
        {live && <Pill tone="tint">Live</Pill>}
      </div>

      {/* Mock widget painted with this design */}
      <div className="mt-3">
        <div style={{ background: theme.backgroundColor, fontFamily: theme.fontFamily, color: theme.textColor, borderRadius: 16, overflow: 'hidden', border: '1px solid rgba(15,23,42,.10)', boxShadow: '0 10px 28px rgba(6,10,26,.18)' }}>
          <div style={{ background: head.bg, color: head.text, borderBottom: `1px solid ${head.border}`, display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px' }}>
            <BrandMark logoUrl={logoUrl} name={companyName} chip={head.chip} ink={head.text} />
            <span style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</span>
            <span style={{ marginLeft: 'auto', color: head.muted, fontSize: 16, lineHeight: 1 }}>×</span>
          </div>
          <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 8, minHeight: 168 }}>
            <MockBubble theme={theme} side="bot">Hi there! How can I help you today?</MockBubble>
            <MockBubble theme={theme} side="user">Do you ship internationally?</MockBubble>
            <MockBubble theme={theme} side="bot">Yes, we ship to most countries. Delivery takes 5–7 days.</MockBubble>
          </div>
          <div style={{ display: 'flex', gap: 6, padding: 10, borderTop: '1px solid rgba(15,23,42,.08)' }}>
            <div style={{ flex: 1, border: '1px solid #cbd5e1', borderRadius: 8, padding: '6px 10px', fontSize: 12, color: '#94a3b8', background: '#fff' }}>Type your message…</div>
            <div style={{ background: theme.primaryColor, color: theme.onPrimaryColor, borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 600 }}>Send</div>
          </div>
          <div style={{ borderTop: '1px solid rgba(15,23,42,.08)', padding: '6px 10px 7px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            {showBranding !== false && <span style={{ fontSize: 10, lineHeight: 1.3, color: '#94a3b8' }}>{POWERED_BY}</span>}
            <span style={{ fontSize: 10.5, lineHeight: 1.3, color: '#475569' }}>{AI_NOTICE}</span>
          </div>
        </div>
      </div>

      <div className="mt-auto pt-4">
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <Swatch color={theme.primaryColor} label="Primary" />
          <Swatch color={theme.accentColor} label="Accent" />
          <Swatch color={theme.botBubbleColor} label="Bot bubble" />
          <Swatch color={theme.backgroundColor} label="Background" />
          <span className="ml-1 truncate orb-small text-orb-tertiary">{theme.borderRadius}px corners · {HEADER_LABEL[theme.headerStyle] || theme.headerStyle}</span>
        </div>
        <Button variant={live ? 'secondary' : 'primary'} size="md" className="w-full justify-center" disabled={live || disabled || applying} onClick={onApply}>
          {live ? 'Applied' : applying ? 'Applying…' : 'Apply this design'}
        </Button>
      </div>
    </Card>
  );
}

export default function BrandingStudio() {
  const { ws, tenant } = useSession();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState(null);
  const [scanUrl, setScanUrl] = useState('');
  const [scanning, setScanning] = useState(false);
  const [applyingId, setApplyingId] = useState(null);
  const [logoInput, setLogoInput] = useState('');
  const [colorInput, setColorInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [botNameInput, setBotNameInput] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [savingBranding, setSavingBranding] = useState(false);
  const [pendingLogo, setPendingLogo] = useState(null); // { file, previewUrl }
  const [removingLogo, setRemovingLogo] = useState(false);
  const fileRef = useRef(null);

  const clearPendingLogo = useCallback(() => {
    setPendingLogo((prev) => { if (prev) URL.revokeObjectURL(prev.previewUrl); return null; });
    if (fileRef.current) fileRef.current.value = '';
  }, []);
  useEffect(() => () => { if (pendingLogo) URL.revokeObjectURL(pendingLogo.previewUrl); }, [pendingLogo]);

  const adopt = useCallback((view) => {
    setData(view);
    setBotNameInput(view.botName || '');
    setLogoInput(view.logoSource === 'link' ? view.linkedLogoUrl || '' : '');
    setColorInput(view.primaryColor || '');
    setScanUrl((prev) => prev || view.sourceUrl || '');
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try { adopt(await ws.getBranding()); } catch (e) { setToast({ message: e.message || 'Could not load your brand kit.' }); } finally { setLoading(false); }
  }, [ws, adopt]);
  useEffect(() => { load(); }, [load]);

  const apply = async (themeId) => {
    setApplyingId(themeId ?? 'classic');
    try {
      adopt(await ws.selectTheme(themeId));
      setToast({ message: themeId ? 'Design applied. Your website widget shows it on the next page load.' : 'Back to the classic widget look.' });
    } catch (e) { setToast({ message: e.message || 'Could not apply that design.' }); } finally { setApplyingId(null); }
  };

  const rescan = async (e) => {
    e.preventDefault();
    if (!scanUrl.trim()) return;
    setScanning(true);
    try {
      const view = await ws.scanBranding(scanUrl.trim());
      adopt(view);
      const { logo, colors } = view.found || {};
      if (logo || colors) setToast({ message: `Found ${[logo && 'your logo', colors && 'your brand colours'].filter(Boolean).join(' and ')}. Designs regenerated.` });
      else setToast({ message: 'Couldn’t read a logo or colours from that page. Add them below instead.' });
    } catch (err) { setToast({ message: err.message || 'Scan failed.' }); } finally { setScanning(false); }
  };

  const saveKit = async (e) => {
    e.preventDefault();
    const color = colorInput.trim();
    if (color && !HEX_RE.test(color)) { setToast({ message: 'Enter the brand colour as a hex value, like #1a73e8.' }); return; }
    setSaving(true);
    try {
      let view = data;
      if (pendingLogo) { view = await ws.uploadBrandLogo(pendingLogo.file); clearPendingLogo(); adopt(view); }
      const changes = { primaryColor: color };
      const linkedBefore = data.logoSource === 'link' ? data.linkedLogoUrl || '' : '';
      if (!pendingLogo && logoInput.trim() !== linkedBefore) changes.logoUrl = logoInput.trim();
      adopt(await ws.updateBranding(changes));
      setToast({ message: pendingLogo ? 'Logo uploaded and brand kit saved. Designs regenerated.' : 'Brand kit saved. The three designs were regenerated.' });
    } catch (err) { setToast({ message: err.message || 'Could not save the brand kit.' }); await load(); } finally { setSaving(false); }
  };

  const pickLogo = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type)) { setToast({ message: 'Choose a PNG, JPEG or WebP image.' }); e.target.value = ''; return; }
    if (file.size > MAX_LOGO_BYTES) { setToast({ message: `That image is ${(file.size / (1024 * 1024)).toFixed(1)}MB — logos are limited to 2MB.` }); e.target.value = ''; return; }
    setPendingLogo((prev) => { if (prev) URL.revokeObjectURL(prev.previewUrl); return { file, previewUrl: URL.createObjectURL(file) }; });
  };

  const removeLogo = async () => {
    if (pendingLogo) { clearPendingLogo(); return; }
    setRemovingLogo(true);
    try { adopt(await ws.removeBrandLogo()); setToast({ message: 'Logo removed. Your widget shows your company’s initial instead.' }); }
    catch (err) { setToast({ message: err.message || 'Could not remove the logo.' }); } finally { setRemovingLogo(false); }
  };

  const saveName = async (e) => {
    e.preventDefault();
    const nextName = botNameInput.trim();
    setSavingName(true);
    try {
      const view = await ws.updateBranding({ botName: nextName });
      setData(view); setBotNameInput(view.botName || '');
      setToast({ message: nextName ? 'Bot name saved. The widget shows it on the next page load.' : 'Bot name cleared — the widget uses its default title.' });
    } catch (err) { setToast({ message: err.message || 'Could not save the bot name.' }); } finally { setSavingName(false); }
  };

  const toggleBranding = async (next) => {
    setSavingBranding(true);
    try { adopt(await ws.updateBranding({ showBranding: next })); }
    catch (err) { setToast({ message: err.message || 'Could not update the footer.' }); } finally { setSavingBranding(false); }
  };

  if (loading) return <Card><div className="h-40 animate-pulse rounded-xl bg-orb-subtle" /></Card>;
  if (!data) return <Card><p className="orb-body text-orb-secondary">Couldn’t load your brand kit. <button type="button" onClick={load} className="orb-body-strong text-orb-ink underline">Try again</button></p></Card>;

  const name = tenant?.name || data.siteName || 'Your company';
  const liveId = data.selectedThemeId;
  const busy = applyingId !== null;
  const sourceLine = data.source === 'website' && data.scannedAt
    ? `Read from ${hostOf(data.sourceUrl) || 'your website'} on ${formatDate(data.scannedAt)}`
    : data.source === 'manual' ? 'Set by you' : 'No website scanned yet — the designs use a neutral palette';
  const previewTitle = botNameInput.trim() || name;
  const nameUnchanged = botNameInput.trim() === (data.botName || '');
  const logoPreview = pendingLogo ? pendingLogo.previewUrl : resolveLogo(data.logoUrl);

  return (
    <div className="flex flex-col gap-3 lg:gap-7">
      {/* Bot identity */}
      <Card title="Bot identity" subtitle="The name visitors see at the top of your chat widget.">
        <form onSubmit={saveName} className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
          <Field label="Bot display name" helper={`Up to ${MAX_BOT_NAME} characters — e.g. “Support Assistant” or “Aria from ${name}”. Leave empty for the default title.`}>
            <Input value={botNameInput} maxLength={MAX_BOT_NAME} placeholder="Support Assistant" onChange={(e) => setBotNameInput(e.target.value)} />
          </Field>
          <Button type="submit" size="md" variant="primary" disabled={savingName || nameUnchanged} className={savingName || nameUnchanged ? 'opacity-45' : ''}>
            {savingName ? 'Saving…' : 'Save name'}
          </Button>
        </form>
      </Card>

      {/* Brand kit */}
      <Card
        title="Brand kit"
        subtitle={sourceLine}
        headerRight={<Pill tone={data.source === 'fallback' ? 'neutral' : 'tint'}>{SOURCE_LABEL[data.source] || data.source}</Pill>}
      >
        <div className="grid gap-6 lg:grid-cols-2">
          <div>
            <div className="flex items-center gap-2">
              <h4 className="orb-body-strong text-orb-ink">Logo</h4>
              {pendingLogo ? <Pill tone="yellow">Not saved yet</Pill> : data.logoSource && <Pill tone="neutral">{LOGO_SOURCE_LABEL[data.logoSource]}</Pill>}
            </div>
            {logoPreview ? (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <span title="Checkered = see-through" className="inline-flex items-center rounded-lg p-2"
                  style={{ backgroundColor: '#fff', backgroundImage: 'conic-gradient(#e2e8f0 25%, transparent 0 50%, #e2e8f0 0 75%, transparent 0)', backgroundSize: '12px 12px' }}>
                  <BrandMark logoUrl={logoPreview} name={name} size={36} />
                </span>
                <span className="min-w-0 flex-1 orb-small text-orb-secondary">
                  {pendingLogo ? `${pendingLogo.file.name} — click “Save & regenerate” to use it.` : 'Your logo. The background is removed on save so only the artwork shows.'}
                </span>
                <Button size="sm" onClick={removeLogo} disabled={removingLogo || saving}>{pendingLogo ? 'Cancel' : 'Remove logo'}</Button>
              </div>
            ) : (
              <p className="mt-2 orb-small text-orb-secondary">No logo yet — the widget shows your company’s initial. Upload one, rescan your website, or paste a logo URL below.</p>
            )}

            <div className="mt-4">
              <label htmlFor="brand-logo-file" className="orb-small-medium text-orb-secondary">Upload your own logo</label>
              <input id="brand-logo-file" ref={fileRef} type="file" accept="image/png, image/jpeg, image/webp" onChange={pickLogo} disabled={saving}
                className="mt-1.5 block w-full orb-small text-orb-secondary file:mr-3 file:cursor-pointer file:rounded-lg file:border file:border-orb-stroke file:bg-orb-white file:px-3 file:py-1.5 file:orb-small-medium file:text-orb-ink hover:file:bg-orb-subtle" />
              <p className="mt-1 orb-small text-orb-tertiary">PNG, JPEG or WebP, up to 2MB. A square or wide logo with a transparent background looks best.</p>
            </div>

            <h4 className="mt-5 orb-body-strong text-orb-ink">Brand colours</h4>
            {data.colors?.length ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {data.colors.map((c) => (
                  <span key={c} className="inline-flex items-center gap-2 rounded-full border border-orb-hairline py-1 pl-1 pr-3 orb-small text-orb-secondary">
                    <span className="size-5 rounded-full ring-1 ring-orb-hairline" style={{ backgroundColor: c }} />{c}
                  </span>
                ))}
              </div>
            ) : (
              <p className="mt-2 orb-small text-orb-secondary">No brand colours found yet. Rescan your website or set your colour below — until then the designs use a neutral palette.</p>
            )}
            {data.fontHints?.length > 0 && <p className="mt-3 orb-small text-orb-tertiary">Font on your site: <span className="text-orb-secondary">{data.fontHints.join(', ')}</span></p>}
          </div>

          <form onSubmit={rescan} className="flex flex-col gap-3">
            <Field label="Your website" helper="We read the logo and colours from this page only — nothing else is crawled.">
              <Input type="url" placeholder="https://www.example.com" value={scanUrl} onChange={(e) => setScanUrl(e.target.value)} />
            </Field>
            <div><Button type="submit" size="md" disabled={scanning || !scanUrl.trim()} className={scanning ? 'opacity-45' : ''}>{scanning ? 'Scanning…' : 'Rescan website'}</Button></div>
          </form>
        </div>

        <form onSubmit={saveKit} className="mt-6 grid gap-4 border-t border-orb-hairline pt-6 sm:grid-cols-[minmax(0,1fr)_220px_auto] sm:items-end">
          <Field label="Logo image URL" helper={data.logoSource === 'upload' && !pendingLogo ? 'Using your uploaded logo. Paste a URL to replace it.' : 'PNG, SVG or JPG on https. Leave empty to show your initial.'}>
            <Input type="url" placeholder="https://www.example.com/logo.png" value={logoInput} onChange={(e) => setLogoInput(e.target.value)} disabled={!!pendingLogo} />
          </Field>
          <Field label="Brand colour">
            <div className="flex items-center gap-2">
              <input type="color" aria-label="Pick brand colour" value={HEX_RE.test(colorInput) ? colorInput : '#5C5EF2'} onChange={(e) => setColorInput(e.target.value)}
                className="h-[38px] w-11 shrink-0 cursor-pointer rounded-lg border border-orb-stroke bg-orb-white p-1" />
              <Input placeholder="#1a73e8" value={colorInput} onChange={(e) => setColorInput(e.target.value)} />
            </div>
          </Field>
          <Button type="submit" size="md" variant="primary" disabled={saving} className={saving ? 'opacity-45' : ''}>{saving ? 'Saving…' : 'Save & regenerate'}</Button>
        </form>
      </Card>

      {/* Footer & notices */}
      <Card title="Footer & notices" subtitle="The strip at the very bottom of your chat widget." headerRight={<Pill tone="tint">Free</Pill>}>
        <div className="flex flex-col gap-4">
          <Checkbox checked={data.showBranding !== false} onChange={(e) => toggleBranding(e.target.checked)}>
            <span className="orb-body-strong text-orb-ink">Show the “{POWERED_BY}” badge</span>
            <span className="mt-0.5 block orb-small text-orb-secondary">A small credit line at the bottom of the widget. Turn it off at no charge.{savingBranding && <span className="ml-2">Saving…</span>}</span>
          </Checkbox>
          <div className="flex items-start gap-3 rounded-xl border border-orb-hairline bg-orb-subtle p-3">
            <span className="mt-0.5 shrink-0" aria-hidden>🔒</span>
            <p className="orb-small text-orb-secondary"><span className="orb-small-strong text-orb-ink">“{AI_NOTICE}”</span> is always shown and can’t be hidden — visitors must know they’re talking to an AI, so it isn’t affected by any branding or theme setting.</p>
          </div>
        </div>
      </Card>

      {/* Designs */}
      <div>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="orb-card-title text-orb-ink">Choose your widget design</h3>
            <p className="mt-0.5 orb-small text-orb-secondary">{liveId ? 'The highlighted design is live on your website.' : 'Your widget is using the classic look. Apply a design to brand it.'}</p>
          </div>
          {liveId && <Button size="md" onClick={() => apply(null)} disabled={busy} className={applyingId === 'classic' ? 'opacity-45' : ''}>{applyingId === 'classic' ? 'Applying…' : 'Use the classic look'}</Button>}
        </div>
        <div className="grid gap-3 lg:grid-cols-3 lg:gap-7">
          {data.themes.map((theme) => (
            <ThemeCard key={theme.id} theme={theme} companyName={name} title={previewTitle}
              logoUrl={pendingLogo ? pendingLogo.previewUrl : resolveLogo(theme.logoBadge?.variant === 'reversed' && data.logoUrlReversed ? data.logoUrlReversed : data.logoUrl)}
              showBranding={data.showBranding} live={liveId === theme.id} applying={applyingId === theme.id} disabled={busy} onApply={() => apply(theme.id)} />
          ))}
        </div>
      </div>

      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </div>
  );
}
