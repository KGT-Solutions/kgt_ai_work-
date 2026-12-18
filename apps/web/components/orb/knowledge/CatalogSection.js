import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Card, Button, Pill, Checkbox, Field, Input, Textarea, Select, Drawer, Toast, cx } from '..';
import { QK, useCatalog, useProducts } from '../queries';
import { useSession } from '../../shell/DashboardShell';

// Product & course catalog (Feature 1). A CSV, or an .xlsx workbook with a
// sheet/column-mapping step, becomes structured tenant-scoped rows plus a
// document the bots answer price/product questions from. Orb translation of the
// dashboard CatalogPanel + CatalogTable + XlsxMapping. Reads via the shared
// hooks; every upload / item change invalidates QK.catalog + QK.products (and
// the knowledge document + readiness, which the import keeps in sync).

const REQUIRED_HEADERS = ['Product Name', 'SKU', 'Price', 'Description'];
const TEMPLATE_CSV = 'Product Name,SKU,Price,Description,Category,Image URL,Product URL\n'
  + 'Example Widget,WID-001,$19.99,A short description of the product,Widgets,https://example.com/widget.jpg,https://store.example.com/widget\n'
  + 'Example Gadget,GAD-002,$149.00,Another product description,Gadgets,,\n';

// The fields an .xlsx column can map to, with the keywords used to auto-guess a
// column from its header text. `name` is the only required one.
const XLSX_FIELDS = [
  { key: 'name', label: 'Product / item name', required: true, keywords: ['name', 'title', 'product', 'item', 'course'] },
  { key: 'price', label: 'Price', keywords: ['price', 'cost', 'amount', 'mrp', 'rate', 'fee'] },
  { key: 'description', label: 'Description / details', keywords: ['desc', 'detail', 'about', 'summary'] },
  { key: 'category', label: 'Category / type', keywords: ['category', 'type', 'group', 'collection'] },
  { key: 'sku', label: 'SKU / code', keywords: ['sku', 'code', 'id', 'ref'] },
  { key: 'imageUrl', label: 'Image URL', keywords: ['image', 'photo', 'img', 'picture'] },
  { key: 'productUrl', label: 'Product / buy URL', keywords: ['url', 'link', 'buy', 'product url'] }
];
const BLANK = { name: '', sku: '', price: '', category: '', description: '', imageUrl: '', productUrl: '' };

function downloadTemplate() {
  const blob = new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = 'product-catalog-template.csv';
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

// Best-effort column guess: the first header whose text contains a field keyword.
function guessMapping(headers) {
  const used = new Set();
  const mapping = {};
  for (const field of XLSX_FIELDS) {
    const idx = headers.findIndex((h, i) => !used.has(i) && field.keywords.some((kw) => String(h).toLowerCase().includes(kw)));
    if (idx >= 0) { mapping[field.key] = idx; used.add(idx); }
  }
  return mapping;
}

function Thumb({ src, alt }) {
  const [ok, setOk] = useState(true);
  if (!src || !ok) return <span className="flex size-10 items-center justify-center rounded-md bg-orb-subtle orb-small text-orb-tertiary">—</span>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} onError={() => setOk(false)} className="size-10 rounded-md object-cover" />;
}

export default function CatalogSection() {
  const { ws } = useSession();
  const qc = useQueryClient();
  const { data: summary, isLoading: summaryLoading } = useCatalog();
  const { data: products = [], isLoading: productsLoading } = useProducts();

  const [sells, setSells] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [preview, setPreview] = useState(null); // { fileName, sheets }
  const [pendingFile, setPendingFile] = useState(null);
  const [editing, setEditing] = useState(null); // product, or {} for new, or null
  const [confirmId, setConfirmId] = useState(null);
  const [toast, setToast] = useState(null);
  const csvRef = useRef(null);
  const xlsxRef = useRef(null);

  // Businesses that already have a catalog are opted in by default.
  useEffect(() => { if (summary?.hasCatalog) setSells(true); }, [summary]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: QK.catalog });
    qc.invalidateQueries({ queryKey: QK.products });
    qc.invalidateQueries({ queryKey: QK.documents });
    qc.invalidateQueries({ queryKey: QK.readiness });
  };

  const importedMsg = (r) => `Imported ${r.productCount} product${r.productCount === 1 ? '' : 's'}${r.skipped ? ` (${r.skipped} row${r.skipped === 1 ? '' : 's'} skipped)` : ''}.`;

  const onCsv = async (e) => {
    const file = e.target.files?.[0];
    if (csvRef.current) csvRef.current.value = '';
    if (!file) return;
    if (!/\.csv$/i.test(file.name)) { setToast({ message: 'Please choose a .csv file.' }); return; }
    setUploading(true);
    try {
      const r = await ws.uploadCatalog(file);
      setToast({ message: importedMsg(r) });
      refresh();
    } catch (err) {
      setToast({ message: err.message || 'Upload failed.' });
    } finally {
      setUploading(false);
    }
  };

  const onXlsx = async (e) => {
    const file = e.target.files?.[0];
    if (xlsxRef.current) xlsxRef.current.value = '';
    if (!file) return;
    if (!/\.xlsx$/i.test(file.name)) { setToast({ message: 'Choose an .xlsx workbook. Save an older .xls file as .xlsx first.' }); return; }
    setUploading(true);
    try {
      const p = await ws.previewCatalogXlsx(file);
      if (!p.sheets?.length) { setToast({ message: 'No sheets were found in that workbook.' }); return; }
      setPreview(p); setPendingFile(file);
    } catch (err) {
      setToast({ message: err.message || 'Could not read that workbook.' });
    } finally {
      setUploading(false);
    }
  };

  const onImported = (r) => {
    setToast({ message: importedMsg(r) });
    setPreview(null); setPendingFile(null);
    refresh();
  };

  const removeProduct = async (id) => {
    try {
      await ws.deleteProduct(id);
      setConfirmId(null);
      setToast({ message: 'Item deleted.' });
      refresh();
    } catch (e) {
      setToast({ message: e.message || 'Could not delete that item.' });
    }
  };

  const count = summary?.productCount ?? products.length;

  return (
    <Card title="Product & course catalog" subtitle="Give your bots exact product and course data so they can answer price, availability and spec questions accurately.">
      <div className="flex flex-col gap-4">
        {/* Gating checkbox: businesses that sell products/courses opt in. */}
        <div className="rounded-xl border border-orb-hairline bg-orb-subtle p-4">
          <Checkbox checked={sells} onChange={(e) => setSells(e.target.checked)}>
            <span className="orb-body-strong text-orb-ink">Do you sell physical products, digital items, or courses?</span>
          </Checkbox>
        </div>

        {sells && (
          <>
            <div className="rounded-xl border border-orb-blue-tint bg-orb-subtle p-4 orb-small text-orb-secondary">
              <p className="orb-body-strong text-orb-ink">What to upload</p>
              <p className="mt-1">A CSV or Excel (.xlsx) catalog with your <span className="font-medium text-orb-ink">product or course names, SKUs/codes, prices and descriptions</span>.</p>
              <p className="mt-2 orb-body-strong text-orb-ink">Why it matters</p>
              <p className="mt-1">Your bots answer buying questions straight from this data — exact prices, what&apos;s included, availability — which is what turns a browsing visitor into a conversion.</p>
            </div>

            <div>
              {summaryLoading ? (
                <span className="inline-block h-[22px] w-28 animate-pulse rounded bg-orb-subtle" />
              ) : (
                <Pill tone={count > 0 ? 'tint' : 'neutral'}>{count > 0 ? `${count} active item${count === 1 ? '' : 's'}` : 'No items yet'}</Pill>
              )}
            </div>

            {preview ? (
              <XlsxMapping preview={preview} file={pendingFile} busy={uploading} setBusy={setUploading}
                onImported={onImported} onCancel={() => { setPreview(null); setPendingFile(null); }} onError={(m) => setToast({ message: m })} />
            ) : (
              <div className="rounded-xl border border-dashed border-orb-light-grey bg-orb-subtle p-5 text-center">
                <p className="orb-body text-orb-ink">Bulk upload a catalog (.csv or .xlsx)</p>
                <p className="mt-1 orb-small text-orb-secondary">CSV columns: {REQUIRED_HEADERS.join(', ')} (optional: Category, Image URL, Product URL). Excel (.xlsx): pick the sheet and map columns next.</p>
                <input ref={csvRef} type="file" accept=".csv,text/csv" onChange={onCsv} className="hidden" />
                <input ref={xlsxRef} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onXlsx} className="hidden" />
                <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
                  <Button size="md" variant="primary" disabled={uploading} className={uploading ? 'opacity-45' : ''} onClick={() => csvRef.current?.click()}>
                    {uploading ? 'Working…' : (count > 0 ? 'Replace via CSV' : 'Upload CSV')}
                  </Button>
                  <Button size="md" disabled={uploading} onClick={() => xlsxRef.current?.click()}>{count > 0 ? 'Replace via Excel (.xlsx)' : 'Upload Excel (.xlsx)'}</Button>
                  <Button size="md" onClick={downloadTemplate}>Download CSV template</Button>
                </div>
                <p className="mt-3 orb-small text-orb-tertiary">A bulk upload replaces the current catalog. Rows missing a name are skipped.</p>
              </div>
            )}

            {/* The editable catalog. */}
            <div className="mt-2">
              <div className="mb-3 flex items-center justify-between gap-3">
                <p className="orb-small text-orb-secondary">{products.length} item{products.length === 1 ? '' : 's'} in your catalog</p>
                <Button size="md" onClick={() => setEditing({})}>Add item</Button>
              </div>

              {productsLoading ? (
                <div className="h-24 animate-pulse rounded-xl bg-orb-subtle" />
              ) : products.length === 0 ? (
                <div className="rounded-xl border border-dashed border-orb-light-grey bg-orb-subtle p-6 text-center orb-body text-orb-secondary">
                  No items yet. Upload a CSV above, or add one manually.
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-orb-hairline">
                  <table className="w-full min-w-[640px] text-left orb-small">
                    <thead className="bg-orb-subtle text-orb-tertiary">
                      <tr>
                        <th className="px-3 py-2 font-medium">Image</th>
                        <th className="px-3 py-2 font-medium">Name</th>
                        <th className="px-3 py-2 font-medium">SKU</th>
                        <th className="px-3 py-2 font-medium">Price</th>
                        <th className="px-3 py-2 font-medium">Category</th>
                        <th className="px-3 py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-orb-hairline">
                      {products.map((p) => (
                        <tr key={p.id} className="align-middle">
                          <td className="px-3 py-2"><Thumb src={p.imageUrl} alt={p.name} /></td>
                          <td className="px-3 py-2">
                            <span className="orb-small-strong text-orb-ink">{p.name}</span>
                            {p.description && <span className="block max-w-[260px] truncate orb-small text-orb-tertiary">{p.description}</span>}
                          </td>
                          <td className="px-3 py-2 tabular-nums text-orb-secondary">{p.sku}</td>
                          <td className="px-3 py-2 text-orb-secondary">{p.price || '—'}</td>
                          <td className="px-3 py-2 text-orb-secondary">{p.category || '—'}</td>
                          <td className="px-3 py-2 text-right">
                            {confirmId === p.id ? (
                              <span className="inline-flex items-center gap-2">
                                <button type="button" onClick={() => removeProduct(p.id)} className="orb-small-strong text-orb-ink hover:underline">Delete</button>
                                <button type="button" onClick={() => setConfirmId(null)} className="orb-small text-orb-tertiary hover:text-orb-ink">Cancel</button>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-3">
                                <button type="button" onClick={() => setEditing(p)} className="orb-small-strong text-orb-secondary hover:text-orb-ink">Edit</button>
                                <button type="button" onClick={() => setConfirmId(p.id)} className="orb-small text-orb-tertiary hover:text-orb-ink">Delete</button>
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      <ProductDrawer
        open={!!editing}
        product={editing}
        onClose={() => setEditing(null)}
        onSaved={(msg) => { setToast({ message: msg }); refresh(); }}
      />
      <Toast open={!!toast} message={toast?.message} onClose={() => setToast(null)} />
    </Card>
  );
}

// ── .xlsx sheet + column mapping, shown after a workbook is previewed.
function XlsxMapping({ preview, file, busy, setBusy, onImported, onCancel, onError }) {
  const { ws } = useSession();
  const [sheetIdx, setSheetIdx] = useState(preview.sheets[0]?.index ?? 0);
  const sheet = useMemo(() => preview.sheets.find((s) => s.index === sheetIdx) || preview.sheets[0], [preview, sheetIdx]);
  const headers = sheet?.headers || [];
  const [mapping, setMapping] = useState(() => guessMapping(preview.sheets[0]?.headers || []));

  const onSheet = (val) => {
    const idx = Number(val);
    setSheetIdx(idx);
    const next = preview.sheets.find((s) => s.index === idx);
    setMapping(guessMapping(next?.headers || []));
  };

  const setField = (key, value) => setMapping((m) => {
    const next = { ...m };
    if (value === '') delete next[key]; else next[key] = Number(value);
    return next;
  });

  const run = async () => {
    if (mapping.name === undefined) { onError?.('Map a column to the product/item name.'); return; }
    setBusy(true);
    try {
      const r = await ws.importCatalogXlsx(file, { sheets: [{ index: sheetIdx, headerRow: 0, mapping }] });
      onImported(r);
    } catch (err) {
      onError?.(err.message || 'Import failed.');
    } finally {
      setBusy(false);
    }
  };

  const sheetOptions = preview.sheets.map((s) => ({ value: String(s.index), label: `${s.name} (${Math.max(0, s.rowCount - 1)} rows)` }));
  const colOptions = (required) => [
    { value: '', label: required ? '— choose a column —' : '— none —' },
    ...headers.map((h, i) => ({ value: String(i), label: String(h) }))
  ];

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-orb-hairline bg-orb-subtle p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="orb-body-strong text-orb-ink">Map “{preview.fileName}”</p>
          <p className="mt-0.5 orb-small text-orb-secondary">Choose the sheet, then tell us which column holds each field. The first row is treated as headers.</p>
        </div>
        <Field label="Sheet" className="w-56">
          <Select size="md" fullWidth value={String(sheetIdx)} onChange={(e) => onSheet(e.target.value)} options={sheetOptions} ariaLabel="Sheet to import" />
        </Field>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {XLSX_FIELDS.map((f) => (
          <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}`}>
            <Select size="md" fullWidth value={mapping[f.key] === undefined ? '' : String(mapping[f.key])}
              onChange={(e) => setField(f.key, e.target.value)} options={colOptions(f.required)} ariaLabel={f.label} />
          </Field>
        ))}
      </div>

      {sheet?.sampleRows?.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-orb-hairline bg-orb-white">
          <table className="min-w-full orb-small">
            <thead>
              <tr className="border-b border-orb-hairline text-left text-orb-tertiary">
                {headers.map((h, i) => <th key={i} className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {sheet.sampleRows.slice(0, 5).map((row, ri) => (
                <tr key={ri} className="border-b border-orb-hairline text-orb-secondary">
                  {headers.map((_, ci) => <td key={ci} className="max-w-[220px] truncate px-3 py-1.5">{row[ci] ?? ''}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button size="md" variant="primary" disabled={busy} className={busy ? 'opacity-45' : ''} onClick={run}>{busy ? 'Importing…' : 'Import catalog'}</Button>
        <Button size="md" disabled={busy} onClick={onCancel}>Cancel</Button>
        <span className="orb-small text-orb-tertiary">This replaces the current catalog with the mapped rows.</span>
      </div>
    </div>
  );
}

// ── Add / edit one item — an Orb Drawer with full CRUD to /catalog/products/*.
function ProductDrawer({ open, product, onClose, onSaved }) {
  const { ws } = useSession();
  const editing = Boolean(product?.id);
  const [form, setForm] = useState(BLANK);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) { setForm({ ...BLANK, ...(product || {}) }); setSaving(false); setError(''); }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const invalid = !form.name.trim() || !form.sku.trim();

  const save = async () => {
    if (invalid) { setError('Name and SKU are required.'); return; }
    setSaving(true); setError('');
    try {
      const payload = {
        name: form.name.trim(), sku: form.sku.trim(), price: (form.price || '').trim(),
        category: (form.category || '').trim(), description: (form.description || '').trim(),
        imageUrl: (form.imageUrl || '').trim(), productUrl: (form.productUrl || '').trim()
      };
      if (editing) await ws.updateProduct(product.id, payload);
      else await ws.addProduct(payload);
      onSaved(editing ? 'Item updated.' : 'Item added.');
      onClose();
    } catch (e) {
      setError(e.message || 'Could not save that item.');
    } finally {
      setSaving(false);
    }
  };

  const footer = (
    <div className="grid grid-cols-2 gap-2 lg:flex lg:justify-end lg:gap-2">
      <Button size="onbBack" onClick={onClose} disabled={saving}>Cancel</Button>
      <Button size="onb" variant="primary" disabled={saving} className={saving ? 'opacity-45' : ''} onClick={save}>{saving ? 'Saving…' : 'Save item'}</Button>
    </div>
  );

  return (
    <Drawer open={open} onClose={onClose} title={editing ? 'Edit item' : 'Add item'} description="The bots answer price and product questions from this." footer={footer}>
      <div className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Product / course name"><Input value={form.name} onChange={set('name')} autoFocus /></Field>
          <Field label="SKU / code"><Input value={form.sku} onChange={set('sku')} /></Field>
          <Field label="Price" helper="Any format: $19.99, £10–£20, POA"><Input value={form.price} onChange={set('price')} /></Field>
          <Field label="Category" helper="e.g. Electronics, Course"><Input value={form.category} onChange={set('category')} /></Field>
        </div>
        <Field label="Description"><Textarea value={form.description} onChange={set('description')} rows={4} /></Field>
        <Field label="Image URL" helper="A link to a product/course picture (https://…)">
          <div className="flex items-center gap-3">
            <Input value={form.imageUrl} onChange={set('imageUrl')} placeholder="https://…" className="flex-1" />
            <Thumb src={form.imageUrl} alt="" />
          </div>
        </Field>
        <Field label="Product / purchase link" helper="Where the card's button sends buyers (https://…)">
          <Input value={form.productUrl} onChange={set('productUrl')} placeholder="https://store.example/item" />
        </Field>
        {error && <p className="rounded-lg bg-orb-yellow px-3 py-2 orb-small text-orb-ink">{error}</p>}
      </div>
    </Drawer>
  );
}
