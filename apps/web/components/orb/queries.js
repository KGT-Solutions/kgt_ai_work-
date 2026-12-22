import { useQuery } from '@tanstack/react-query';
import { useSession } from '../shell/DashboardShell';

// App-wide Orb read hooks + the canonical query keys. This is the SINGLE source
// of truth for every shared read: a page/card calls the hook, and React Query
// dedupes to one request per key. Reference QK.* in useQuery AND in
// invalidateQueries so a key is never retyped as a string literal (which is how
// `orb-docs` vs `orb-documents` drift happens).

export const QK = {
  documents: ['orb-documents'],
  tickets: ['orb-tickets'],
  apiKeys: ['orb-keys'],
  readiness: ['orb-readiness'],
  catalog: ['orb-catalog'],
  products: ['orb-products'],
  crawlSource: ['orb-crawl-source'],
  crawlRuns: ['orb-crawl-runs'],
  usageDaily: (days) => ['orb-usage-daily', days],
  traffic: (days, bot) => ['orb-traffic', days, bot || 'all'],
  // Integrations — each provider's status/config read. QK.crm matches the
  // ['orb-crm'] key the Leads drawer already reads, so they share one cache.
  crm: ['orb-crm'],
  hubspot: ['orb-hubspot'],
  helpdesk: ['orb-helpdesk'],
  sheets: ['orb-sheets'],
  webhooks: ['orb-webhooks']
};

const browserTz = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
};

// Knowledge documents — shared by the Knowledge page table and the overview
// Documents tile / identity hero. Mutations anywhere invalidate QK.documents.
export function useDocuments() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.documents, queryFn: () => ws.listDocuments()});
}

// Support tickets — shared by the Tickets page and the overview Open-tickets tile.
export function useTickets() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.tickets, queryFn: () => ws.listTickets() });
}

// API keys — overview "Live" status (un-revoked key present).
export function useApiKeys() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.apiKeys, queryFn: () => ws.listApiKeys() });
}

// Daily usage series — feeds the "Questions per day" line AND the Questions /
// AI-answers stat tiles (and the /usage page, same key → shared cache).
export function useDailyUsage(days) {
  const { ws } = useSession();
  return useQuery({
    queryKey: QK.usageDaily(days),
    queryFn: () => ws.getDailyUsage(days),
    select: (r) => r.series
  });
}

// Weekday × hour traffic grid + the derived insights/by-hour/by-day series
// (website-visitor questions, timezone-aware). `bot` filters to one bot
// ('support'|'sales') or null for all; it's part of the key so each bot caches
// separately.
export function useTraffic(days, bot = null) {
  const { ws } = useSession();
  return useQuery({
    queryKey: QK.traffic(days, bot),
    queryFn: () => ws.getTraffic({ days, bot, tz: browserTz() })
  });
}

// Saved readiness report ({ report, running, stale }) — a cheap read, no AI
// call. Shared by the Knowledge card, Test Orb and the overview deployed-bots
// meter. Polls while a background audit is running.
export function useReadiness() {
  const { ws } = useSession();
  return useQuery({
    queryKey: QK.readiness,
    queryFn: () => ws.getReadiness(),
    refetchInterval: (query) => (query.state.data?.running ? 5000 : false)
  });
}

// Product catalog summary ({ hasCatalog, productCount }) — the Knowledge
// Catalog section. Invalidated after any CSV/XLSX upload or item CRUD.
export function useCatalog() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.catalog, queryFn: () => ws.getCatalog() });
}

// The editable catalog rows (listProducts → r.products). Shares QK.products so
// a CSV import and a manual add/edit/delete refresh the same table.
export function useProducts() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.products, queryFn: () => ws.listProducts(), select: (r) => r.products || [] });
}

// Saved sitemap-sync source ({ url, weeklyEnabled, lastRunAt, lastStatus }).
export function useCrawlSource() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.crawlSource, queryFn: () => ws.getCrawlSource() });
}

// Website-sync change-report history (listCrawlRuns → r.runs).
export function useCrawlRuns() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.crawlRuns, queryFn: () => ws.listCrawlRuns(), select: (r) => r.runs || [] });
}

// Integrations status reads. The /integrations directory tiles and each
// provider's drawer share these keys, so a connect/disconnect in the drawer
// updates the tile instantly after an invalidate.
export function useCrmStatus() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.crm, queryFn: () => ws.getCrmStatus() });
}
export function useHubspotStatus() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.hubspot, queryFn: () => ws.getHubspotStatus() });
}
export function useHelpdesk() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.helpdesk, queryFn: () => ws.getHelpdesk() });
}
export function useSheetsSync() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.sheets, queryFn: () => ws.getSheetsSync() });
}
export function useWebhooks() {
  const { ws } = useSession();
  return useQuery({ queryKey: QK.webhooks, queryFn: () => ws.listWebhooks() });
}
