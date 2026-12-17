// ConsentProbe server: dashboard, scan API (server-sent events) and the demo sites.
import express from 'express';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { Memory } from './agent/memory.js';
import { LLM } from './agent/llm.js';
import { Scanner } from './scan/runner.js';
import { Store } from './store.js';
import { runAgentScan, decisionMemory, fixMemory } from './agent/agent.js';
import { startDemoSites, getShopRelease, setShopRelease } from '../demo-sites/server.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data');
const store = new Store(dataDir);
const memory = new Memory(config.hindsight);
const llm = new LLM(config.llm);
let busy = false;

const app = express();
app.use(express.json());
app.use(express.static(join(root, 'public')));
app.use('/shots', express.static(join(dataDir, 'shots')));

app.get('/api/status', async (req, res) => {
  if (!memory.ready) await memory.init();
  res.json({
    memory: { ...memory.status(), count: await memory.count() },
    llm: { available: llm.available, model: llm.model, baseUrl: llm.baseUrl },
    demo: { shopRelease: getShopRelease(), port: config.demoPort },
    busy
  });
});

app.get('/api/scan/stream', async (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
  let url;
  try {
    url = new URL(String(req.query.url || ''));
    if (!/^https?:$/.test(url.protocol)) throw new Error('Only http and https URLs can be scanned');
  } catch (e) {
    send({ type: 'error', message: e.message || 'Invalid URL' }); send({ type: 'end' }); return res.end();
  }
  if (busy) { send({ type: 'error', message: 'A scan is already running' }); send({ type: 'end' }); return res.end(); }
  busy = true;
  try {
    if (!memory.ready) await memory.init();
    await runAgentScan({
      url: url.href,
      useMemory: req.query.memory !== '0',
      showBrowser: req.query.show === '1',
      release: url.hostname === 'shop.localhost' ? getShopRelease() : null,
      memory, llm, scanner: new Scanner({ shotsDir: join(dataDir, 'shots') }), store, emit: send
    });
  } catch (e) {
    send({ type: 'error', message: e.message || String(e) });
  } finally {
    busy = false;
    send({ type: 'end' });
    res.end();
  }
});

app.get('/api/scans', (req, res) => res.json(store.list(req.query.site)));
app.get('/api/scans/:id', (req, res) => { const s = store.get(req.params.id); s ? res.json(s) : res.status(404).json({ error: 'not found' }); });
app.get('/api/sites', (req, res) => res.json(store.sites()));

app.post('/api/decision', async (req, res) => {
  const { scanId, key, decision, scope, note } = req.body || {};
  const scan = store.get(scanId);
  const finding = scan?.findings.find((f) => f.key === key);
  if (!finding || !finding.host) return res.status(400).json({ error: 'Unknown finding' });
  if (!['approved', 'false_positive', 'violation'].includes(decision)) return res.status(400).json({ error: 'Unknown decision' });
  const item = decisionMemory({ site: scan.site, finding, decision, scope, note, by: config.teamMember });
  try {
    await memory.retainMany([item]);
    const f = store.updateFinding(scanId, key, {
      status: decision,
      basis: { kind: 'decision', decision, scope: item.metadata.scope, text: item.content, date: item.metadata.at, justNow: true }
    });
    res.json({ ok: true, finding: f, remembered: memory.ready });
  } catch (e) {
    res.status(502).json({ error: `Could not save to memory: ${e.message}` });
  }
});

app.post('/api/fix', async (req, res) => {
  const { scanId, host, note } = req.body || {};
  const scan = store.get(scanId);
  const item = scan?.resolved.find((r) => r.host === host) || scan?.findings.find((f) => f.host === host);
  if (!item || !String(note || '').trim()) return res.status(400).json({ error: 'Describe the fix first' });
  const mem = fixMemory({ site: scan.site, item, note: String(note).trim(), by: config.teamMember });
  try {
    await memory.retainMany([mem]);
    item.fixNote = mem.metadata.note;
    store.save();
    res.json({ ok: true, remembered: memory.ready });
  } catch (e) {
    res.status(502).json({ error: `Could not save to memory: ${e.message}` });
  }
});

app.get('/api/profile', async (req, res) => {
  const site = String(req.query.site || '');
  if (!memory.ready) return res.status(503).json({ error: 'Memory is offline' });
  try {
    const text = await memory.reflect(`What do you know about the cookie consent setup of ${site}? Cover: the banner and how to refuse it, vendors the team approved or ruled out, open violations, issues that were fixed and how, and what to check in the next release. Use short bullet points under bold headings.`);
    res.json({ site, text });
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

app.post('/api/demo/release', (req, res) => res.json({ shopRelease: setShopRelease(Number(req.body?.release)) }));
app.post('/api/demo/reset', async (req, res) => {
  if (busy) return res.status(409).json({ error: 'A scan is running' });
  store.reset();
  setShopRelease(1);
  await memory.reset();
  res.json({ ok: true, memory: memory.status() });
});

await startDemoSites(config.demoPort);
await memory.init();
app.listen(config.port, '127.0.0.1', () => {
  console.log(`ConsentProbe  http://localhost:${config.port}`);
  console.log(`Demo sites    http://shop.localhost:${config.demoPort}  http://news.localhost:${config.demoPort}`);
  console.log(`Memory        ${memory.ready ? `Hindsight at ${config.hindsight.url}, bank "${config.hindsight.bank}"` : `offline (${memory.error})`}`);
  console.log(`LLM           ${llm.available ? `${llm.model} at ${llm.baseUrl}` : 'not configured (heuristics only)'}`);
});
