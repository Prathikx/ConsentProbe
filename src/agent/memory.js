// Hindsight memory for ConsentProbe. One bank holds the team's shared memory:
// how each site's banner is refused, decisions about vendors, findings and fixes.
import { HindsightClient } from '@vectorize-io/hindsight-client';

const RETAIN_MISSION = `This bank belongs to ConsentProbe, a privacy QA agent that tests whether websites honour cookie consent.
Extract facts about: websites scanned and when; each site's consent banner vendor and the exact button labels clicked to refuse cookies;
third-party vendors by host name and what they did (tracking before consent, tracking after Reject);
team decisions about vendors (approved essential vendor, not a tracker, confirmed violation) and whether they apply to one site or all sites;
fixes the team applied and what changed. Keep host names, button labels and dates exactly as written.`;

const REFLECT_MISSION = `You are ConsentProbe, a privacy QA agent for a small web team. You help them keep cookie consent honest on their websites.
Answer from memory only. Be specific about host names, button labels, dates and team decisions. Say plainly when something is not known.`;

export class Memory {
  constructor({ url, apiKey, bank }) {
    this.url = url;
    this.bank = bank;
    this.client = url ? new HindsightClient({ baseUrl: url, apiKey, userAgent: 'consentprobe/0.1' }) : null;
    this.ready = false;
    this.error = null;
    this.stats = { recalls: 0, retains: 0, reflects: 0 };
  }

  async init() {
    if (!this.client) { this.error = 'HINDSIGHT_URL is not set'; return this.status(); }
    try {
      await this.client.getVersion({ signal: AbortSignal.timeout(4000) });
      await this.client.createBank(this.bank, { reflectMission: REFLECT_MISSION, retainMission: RETAIN_MISSION, signal: AbortSignal.timeout(15000) });
      this.ready = true;
      this.error = null;
    } catch (e) {
      this.ready = false;
      this.error = e.message || String(e);
    }
    return this.status();
  }

  status() { return { url: this.url, bank: this.bank, ready: this.ready, error: this.error, stats: this.stats }; }

  static normalize(r) {
    return {
      id: r.id,
      text: r.text,
      type: r.type || null,
      date: (r.mentioned_at || r.occurred_start || r.metadata?.at || '').slice(0, 10) || null,
      at: r.metadata?.at || r.mentioned_at || r.occurred_start || null,
      metadata: r.metadata || {},
      tags: r.tags || [],
      context: r.context || null
    };
  }

  async recall(query, { maxTokens = 2048, budget = 'mid', tags } = {}) {
    if (!this.ready) return [];
    this.stats.recalls++;
    const res = await this.client.recall(this.bank, query, { maxTokens, budget, tags, tagsMatch: tags ? 'any' : undefined, signal: AbortSignal.timeout(30000) });
    return (res.results || []).map(Memory.normalize);
  }

  /** Stores several memories. Waits for extraction so the next scan can recall them. */
  async retainMany(items) {
    if (!this.ready || !items.length) return 0;
    this.stats.retains += items.length;
    const payload = items.map((it) => ({
      content: it.content,
      context: it.context,
      timestamp: it.timestamp || new Date().toISOString(),
      metadata: Object.fromEntries(Object.entries(it.metadata || {}).map(([k, v]) => [k, String(v)])),
      tags: it.tags || []
    }));
    await this.client.retainBatch(this.bank, payload, { async: false, signal: AbortSignal.timeout(180000) });
    return items.length;
  }

  async reflect(query, { budget = 'low' } = {}) {
    if (!this.ready) return null;
    this.stats.reflects++;
    const res = await this.client.reflect(this.bank, query, { budget, signal: AbortSignal.timeout(120000) });
    return res.text;
  }

  async count() {
    if (!this.ready) return 0;
    try { const r = await this.client.listMemories(this.bank, { limit: 1 }); return r.total ?? 0; } catch { return 0; }
  }

  async reset() {
    if (!this.client) return;
    try { await this.client.deleteBank(this.bank, { signal: AbortSignal.timeout(20000) }); } catch { /* may not exist */ }
    await this.init();
  }
}
