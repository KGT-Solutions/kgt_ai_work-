import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Drawer, Field, Input, Textarea, Select, Button } from '..';
import { QK } from '../queries';
import { DOC_CATEGORIES, DEFAULT_CATEGORY } from '../../../lib/documentCategories';
import { BOT_SCOPES, DEFAULT_BOT_SCOPE } from '../../../lib/botScopes';
import { clientWorkspace } from '../../../lib/api';

// Write an entry — a single-step form wired to the real API. Category options
// are the DocumentCategory enum (CORE_OVERVIEW / FAQ / CUSTOM_POLICY) so no
// mapping is needed. "Used by" is the document's bot scope (AUTO/BOTH/SUPPORT/
// SALES). Save creates/updates the document and refreshes the table + readiness.
const CATEGORY_OPTIONS = DOC_CATEGORIES.map((c) => ({ value: c.id, label: c.short }));
const SCOPE_OPTIONS = BOT_SCOPES.map((s) => ({ value: s.id, label: s.label }));

export default function WriteEntryDrawer({ open, onClose, entry }) {
  const qc = useQueryClient();
  const ws = useMemo(() => clientWorkspace(), []);
  const editing = Boolean(entry?.id); // 2B.10 — opened from ⋯ › Edit
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState(DEFAULT_CATEGORY);
  const [botScope, setBotScope] = useState(DEFAULT_BOT_SCOPE);
  const [text, setText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Prefill from the entry when editing; blank for a new entry.
  useEffect(() => {
    if (open) {
      setTitle(entry?.title || '');
      setCategory(entry?.categoryId || DEFAULT_CATEGORY);
      setBotScope(entry?.botScope || DEFAULT_BOT_SCOPE);
      setText(entry?.content || '');
      setSaving(false); setError('');
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    if (!title.trim()) return setError('Add a title.');
    if (!text.trim()) return setError('Add some text — Orb answers from this.');
    setSaving(true);
    setError('');
    try {
      if (editing) await ws.updateDocument(entry.id, { title: title.trim(), content: text, category, botScope });
      else await ws.createDocument({ title: title.trim(), content: text, category, botScope });
      qc.invalidateQueries({ queryKey: QK.documents });
      qc.invalidateQueries({ queryKey: ['orb-readiness'] });
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not save that entry.');
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
      <span className="orb-small text-orb-secondary">Orb uses it from the next chat.</span>
      <div className="grid grid-cols-2 gap-2 lg:flex lg:gap-2">
        <Button size="onbBack" onClick={onClose} disabled={saving}>Cancel</Button>
        <Button size="onb" variant="primary" disabled={saving} className={saving ? 'opacity-45' : ''} onClick={save}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Save entry'}</Button>
      </div>
    </div>
  );

  return (
    <Drawer open={open} onClose={onClose} title={editing ? 'Edit entry' : 'Write an entry'} description={editing ? 'Update the text or category. Orb uses it from the next chat.' : 'For what your website and files don’t say.'} footer={footer}>
      <div className="flex flex-col gap-5">
        <Field label="Title">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Sunday branch hours" />
        </Field>
        <Field label="Category" helper="FAQ is read first for patient questions.">
          <Select fullWidth size="md" value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORY_OPTIONS} ariaLabel="Category" />
        </Field>
        <Field label="Used by" helper="Which bot answers from this. Auto routes each section to the bot it fits.">
          <Select fullWidth size="md" value={botScope} onChange={(e) => setBotScope(e.target.value)} options={SCOPE_OPTIONS} ariaLabel="Used by" />
        </Field>
        <Field label="Text" helper={`Start a line with ## to split long text into sections. ${text.length} characters`}>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder={'## Sunday hours\nKharadi: 9 am to 1 pm, consultations by appointment.'} />
        </Field>
        {error && <p className="rounded-lg bg-orb-yellow px-3 py-2 orb-small text-orb-ink">{error}</p>}
      </div>
    </Drawer>
  );
}
