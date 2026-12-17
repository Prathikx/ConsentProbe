// ConsentProbe dashboard.
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
const time = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '');
const api = async (path, opts = {}) => {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
};

const state = { scan: null, status: null, site: null };
const STATUS_LABEL = { violation: 'Violation', needs_review: 'Needs review', approved: 'Approved vendor', false_positive: 'Not a tracker' };
const KIND_LABEL = { info: 'Agent', memory: 'Memory', act: 'Action', think: 'LLM', warn: 'Note', ok: 'Done' };
const BEHAVIOUR = { before_consent: 'Before consent', after_reject: 'After Reject', no_reject: 'No way to refuse', no_banner: 'No banner' };

// ---------- status ----------
async function loadStatus() {
  try {
    const s = await api('/api/status');
    state.status = s;
    const m = $('#memChip');
    if (s.memory.ready) { m.className = 'chip on'; m.textContent = `Hindsight memory · ${s.memory.count} memories`; m.title = `${s.memory.url} · bank ${s.memory.bank}`; }
    else { m.className = 'chip off'; m.textContent = 'Memory offline'; m.title = s.memory.error || ''; }
    const l = $('#llmChip');
    if (s.llm.available) { l.className = 'chip okc'; l.textContent = `LLM · ${s.llm.model.split('/').pop()}`; }
    else { l.className = 'chip off'; l.textContent = 'LLM off · heuristics only'; }
    document.querySelectorAll('[data-release]').forEach((b) => b.classList.toggle('on', Number(b.dataset.release) === s.demo.shopRelease));
  } catch { /* server restarting */ }
}

// ---------- live timeline ----------
function addStep(ev) {
  const li = document.createElement('li');
  li.className = `k-${ev.kind || 'info'}`;
  let extra = '';
  if (ev.memories?.length) {
    extra = `<ul class="memquotes">${ev.memories.map((m) => `<li>“${esc(m.text)}”<small>${esc(m.usedFor)}${m.date ? ' · ' + esc(day(m.date)) : ''}</small></li>`).join('')}</ul>`;
  }
  li.innerHTML = `<span class="tag">${KIND_LABEL[ev.kind] || 'Agent'}</span><div class="txt">${esc(ev.text)}${extra}</div>`;
  $('#timeline').appendChild(li);
  li.scrollIntoView({ block: 'nearest' });
}

function startScan(url) {
  const useMemory = $('#useMemory').checked;
  const show = $('#showBrowser').checked;
  $('#empty').hidden = true;
  $('#live').hidden = false;
  $('#result').hidden = true;
  $('#timeline').innerHTML = '';
  $('#liveTitle').textContent = useMemory ? 'Agent at work, with memory' : 'Agent at work, memory switched off';
  $('#liveSpin').className = 'spin';
  $('#runBtn').disabled = true;
  $('#recalled').innerHTML = '';
  $('#profile').innerHTML = 'Hindsight reflects on everything it has learned about the selected site.';
  const es = new EventSource(`/api/scan/stream?url=${encodeURIComponent(url)}&memory=${useMemory ? 1 : 0}&show=${show ? 1 : 0}`);
  es.onmessage = (msg) => {
    const ev = JSON.parse(msg.data);
    if (ev.type === 'step') addStep(ev);
    else if (ev.type === 'result') { state.scan = ev.scan; renderScan(ev.scan); $('#saving').hidden = !ev.scan.retaining; }
    else if (ev.type === 'retained') { $('#saving').hidden = true; if (state.scan) state.scan.retaining = false; loadStatus(); }
    else if (ev.type === 'error') { addStep({ kind: 'warn', text: `Error: ${ev.message}` }); }
    else if (ev.type === 'end') { es.close(); $('#runBtn').disabled = false; $('#liveSpin').className = 'spin done'; $('#saving').hidden = true; loadStatus(); }
  };
  es.onerror = () => { es.close(); $('#runBtn').disabled = false; $('#liveSpin').className = 'spin done'; };
}

// ---------- results ----------
function stat(n, label, cls = '') { return `<div class="stat ${cls}"><b>${esc(n)}</b><span>${esc(label)}</span></div>`; }

function renderScan(scan) {
  state.site = scan.site;
  $('#result').hidden = false;
  const m = scan.metrics;
  $('#resTitle').textContent = `${scan.site}${scan.release ? ` · release ${scan.release}.0` : ''}`;
  $('#resMeta').textContent = `Scanned ${day(scan.at)} at ${time(scan.at)} · ${(m.durationMs / 1000).toFixed(0)} s · ${m.requests} requests · ${m.thirdPartyHosts} third-party hosts · ${scan.memory ? `memory on, ${m.memoriesRecalled} memories recalled` : 'memory off'}`;
  const refusal = scan.nav.ok ? `${scan.nav.steps.length} clicks` : 'failed';
  $('#stats').innerHTML = [
    stat(m.needsAttention, 'need your attention', m.needsAttention ? 'warn' : 'ok'),
    stat(m.autoHandled, 'handled from memory', 'mem'),
    stat(m.openIssues, 'open consent issues', m.openIssues ? 'bad' : 'ok'),
    stat(refusal, scan.nav.ok ? `to refuse cookies · ${scan.nav.llmCalls} LLM calls · via ${scan.nav.via}` : 'could not refuse cookies', scan.nav.via === 'memory' ? 'mem' : '')
  ].join('');

  const findings = [...scan.findings].sort((a, b) => order(a) - order(b));
  $('#findings').innerHTML = findings.length
    ? `<h3 class="sectitle">Findings</h3>${findings.map((f) => findingCard(scan, f)).join('')}`
    : '<h3 class="sectitle">Findings</h3><p class="muted">No consent problems found. Every tracker waited for the visitor\'s choice.</p>';

  $('#resolved').innerHTML = scan.resolved?.length
    ? `<h3 class="sectitle">Fixed since the last scan</h3>${scan.resolved.map((r) => resolvedCard(scan, r)).join('')}` : '';
  $('#okList').innerHTML = scan.okAfterAccept?.length
    ? `<h3 class="sectitle">Working as intended</h3><p class="oklist">These waited for consent: ${scan.okAfterAccept.map((o) => `${esc(o.vendor)} (${esc(o.categoryLabel)})`).join(', ')}.</p>` : '';
  $('#shots').innerHTML = [['banner', 'Banner on first visit'], ['afterReject', 'After refusing, page reloaded']]
    .filter(([k]) => scan.shots?.[k]).map(([k, cap]) => `<figure><img src="/shots/${encodeURIComponent(scan.shots[k])}" alt="${esc(cap)}" loading="lazy"><figcaption>${esc(cap)}</figcaption></figure>`).join('');

  renderRecalled(scan);
  loadCurve(scan.site);
}

const order = (f) => ({ violation: 0, needs_review: 1, approved: 2, false_positive: 3 }[f.status] ?? 4) - (f.isNew ? 0.5 : 0);

function findingCard(scan, f) {
  const badges = [`<span class="badge b-${f.status}">${STATUS_LABEL[f.status] || f.status}</span>`];
  if (scan.memory && f.isNew) badges.push('<span class="badge b-new">New since last scan</span>');
  else if (scan.memory && f.firstSeen && f.isNew === false) badges.push(`<span class="badge b-known">Known since ${esc(day(f.firstSeen))}</span>`);
  const basis = f.basis ? `<div class="basis"><b>${f.basis.justNow ? 'Saved to memory just now' : `From memory · team decision, ${esc(day(f.basis.date))}`}${f.basis.scope === 'team' ? ' · all our sites' : ''}</b><br>${esc(f.basis.text)}</div>` : '';
  const fix = f.fix ? `<div class="fix"><b>Fix:</b> ${esc(f.fix)}${f.fixBasis ? `<span class="from">Learned from an earlier fix (${esc(day(f.fixBasis.date))}): ${esc(f.fixBasis.text.slice(0, 160))}</span>` : ''}</div>` : '';
  const ev = (f.evidence || []).map((e) => `<li>${esc(e.run)} · ${esc(e.phase === 'after' ? 'after the choice' : 'on load')} · +${esc(e.t)} ms<br><code>${esc(e.url)}</code></li>`).join('');
  const canDecide = f.host && !(f.basis && f.basis.kind === 'decision');
  return `<article class="finding st-${esc(f.status)}" data-key="${esc(f.key)}">
    <div class="fhead">${badges.join('')}<h4>${esc(f.title)}</h4></div>
    <p class="fmeta">${esc(f.host || 'Whole site')}${f.subdomains?.length > 1 ? ` (${f.subdomains.length} hosts)` : ''}${f.categoryLabel ? ' · ' + esc(f.categoryLabel) : ''} · ${(f.behaviours || []).map((b) => esc(BEHAVIOUR[b] || b)).join(', ')}</p>
    <p class="expl">${esc(f.explanation || '')}</p>
    ${basis}${fix}
    <details class="evid"><summary>Evidence and legal basis</summary>
      ${ev ? `<ul>${ev}</ul>` : ''}
      ${f.identifiers?.length ? `<p>Identifiers: <code>${esc(f.identifiers.join(', '))}</code></p>` : ''}
      ${f.cookies?.length ? `<p>Cookies set: <code>${esc(f.cookies.join(', '))}</code></p>` : ''}
      ${(f.law || []).map((l) => `<p class="muted">${esc(l)}</p>`).join('')}
      ${f.note ? `<p class="muted">${esc(f.note)}</p>` : ''}
    </details>
    ${canDecide ? `<div class="actions">
      <button type="button" data-act="violation">Confirm violation</button>
      <button type="button" data-act="approved">Approve vendor</button>
      <button type="button" data-act="false_positive">Not a tracker</button>
    </div>` : ''}
  </article>`;
}

function resolvedCard(scan, r) {
  return `<div class="resolved-card" data-host="${esc(r.host)}">
    <h4>${esc(r.vendor)} no longer ${r.behaviours?.includes('after_reject') ? 'tracks after Reject' : 'shows its earlier problem'}</h4>
    <p class="small muted">Open since ${esc(day(r.since))}. Tell the agent what fixed it, and it will suggest the same fix next time.</p>
    ${r.fixNote ? `<p class="small"><b>Remembered fix:</b> ${esc(r.fixNote)}</p>` : `<form class="fixform"><input name="note" placeholder="What changed? e.g. moved the pixel inside the consent callback" required><button type="submit">Save fix to memory</button></form>`}
  </div>`;
}

function renderRecalled(scan) {
  const list = scan.recalled || [];
  $('#recallNote').textContent = !scan.memory
    ? 'Memory was switched off, so nothing was recalled.'
    : list.length ? `${list.length} memories recalled before the agent acted.` : 'Nothing recalled yet: this was the first scan.';
  $('#recalled').innerHTML = list.slice(0, 14).map((m) => `<li><span class="meta">${esc(m.usedFor)}${m.date ? ' · ' + esc(day(m.date)) : ''}</span>${esc(m.text)}</li>`).join('');
}

async function loadCurve(site) {
  const scans = await api(`/api/scans?site=${encodeURIComponent(site)}`).catch(() => []);
  if (!scans.length) { $('#curve').innerHTML = ''; return; }
  const max = Math.max(1, ...scans.map((s) => s.metrics.needsAttention + s.metrics.autoHandled));
  $('#curve').innerHTML = scans.slice(-8).map((s, i, arr) => {
    const m = s.metrics;
    const att = (m.needsAttention / max) * 100;
    const mem = (m.autoHandled / max) * 100;
    const n = scans.length - arr.length + i + 1;
    return `<div class="crow"><span>Scan ${n}${s.release ? ` · v${s.release}` : ''}</span>
      <div class="cbars" title="${m.needsAttention} needed attention, ${m.autoHandled} handled from memory"><span class="att" style="width:${att}%"></span><span class="mem" style="width:${mem}%"></span></div>
      <span class="cnote">${m.needsAttention} for a human · ${m.autoHandled} from memory · refusal ${s.nav.ok ? `${s.nav.llmCalls} LLM calls, ${(s.nav.ms / 1000).toFixed(1)} s` : 'failed'}${s.memory ? '' : ' · memory off'}</span></div>`;
  }).join('') + '<div class="legend"><span><i style="background:var(--warn)"></i>Needed a human</span><span><i style="background:var(--mem)"></i>Handled from memory</span></div>';
}

// ---------- actions ----------
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('button');
  if (!btn) return;
  if (btn.dataset.url) { $('#url').value = btn.dataset.url; return; }
  if (btn.dataset.release) {
    await api('/api/demo/release', { method: 'POST', body: { release: Number(btn.dataset.release) } });
    return loadStatus();
  }
  if (btn.dataset.act) return openDecision(btn);
  if (btn.dataset.save) return saveDecision(btn);
  if (btn.id === 'resetBtn') {
    if (!confirm('Reset the demo? This deletes the scan history and the Hindsight memory bank.')) return;
    btn.disabled = true;
    try { await api('/api/demo/reset', { method: 'POST' }); } finally { btn.disabled = false; }
    state.scan = null;
    $('#result').hidden = true; $('#live').hidden = true; $('#empty').hidden = false;
    $('#recalled').innerHTML = ''; $('#curve').innerHTML = '';
    return loadStatus();
  }
  if (btn.id === 'profileBtn') return loadProfile();
});

function openDecision(btn) {
  const card = btn.closest('.finding');
  card.querySelector('.decide')?.remove();
  const act = btn.dataset.act;
  const prompt = { violation: 'Who owns the fix? (optional)', approved: 'Why is it approved? e.g. support chat, covered by contract', false_positive: 'Why is it not a tracker? e.g. image CDN, no personal data' }[act];
  const wrap = document.createElement('div');
  wrap.className = 'decide';
  wrap.innerHTML = `<div class="row"><input name="note" placeholder="${esc(prompt)}">
    ${act === 'violation' ? '' : '<select name="scope" aria-label="Applies to"><option value="team">All our sites</option><option value="site">This site only</option></select>'}</div>
    <div class="row"><button type="button" class="primary" data-save="${esc(act)}">Save decision to memory</button></div>`;
  card.appendChild(wrap);
  wrap.querySelector('input').focus();
}

async function saveDecision(btn) {
  const card = btn.closest('.finding');
  const wrap = btn.closest('.decide');
  btn.disabled = true;
  btn.textContent = 'Saving to Hindsight…';
  try {
    const r = await api('/api/decision', {
      method: 'POST',
      body: { scanId: state.scan.id, key: card.dataset.key, decision: btn.dataset.save, note: wrap.querySelector('[name=note]').value, scope: wrap.querySelector('[name=scope]')?.value || 'site' }
    });
    Object.assign(state.scan.findings.find((f) => f.key === card.dataset.key), r.finding);
    renderScan(state.scan);
    loadStatus();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = 'Save decision to memory';
    wrap.insertAdjacentHTML('beforeend', `<p class="err">${esc(err.message)}</p>`);
  }
}

document.addEventListener('submit', async (e) => {
  if (e.target.id === 'scanForm') { e.preventDefault(); return startScan($('#url').value.trim()); }
  if (e.target.classList.contains('fixform')) {
    e.preventDefault();
    const card = e.target.closest('.resolved-card');
    const note = e.target.note.value.trim();
    const b = e.target.querySelector('button');
    b.disabled = true; b.textContent = 'Saving to Hindsight…';
    try {
      await api('/api/fix', { method: 'POST', body: { scanId: state.scan.id, host: card.dataset.host, note } });
      state.scan.resolved.find((r) => r.host === card.dataset.host).fixNote = note;
      renderScan(state.scan);
      loadStatus();
    } catch (err) { b.disabled = false; b.textContent = 'Save fix to memory'; card.insertAdjacentHTML('beforeend', `<p class="err">${esc(err.message)}</p>`); }
  }
});

function renderMarkdown(md) {
  const lines = esc(md).split(/\r?\n/);
  let html = ''; let inList = false;
  for (const raw of lines) {
    const line = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
    if (/^\s*[-*]\s+/.test(raw)) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${line.replace(/^\s*[-*]\s+/, '')}</li>`; continue; }
    if (inList) { html += '</ul>'; inList = false; }
    if (/^#+\s/.test(raw)) html += `<p><b>${line.replace(/^#+\s/, '')}</b></p>`;
    else if (raw.trim()) html += `<p>${line}</p>`;
  }
  return html + (inList ? '</ul>' : '');
}

async function loadProfile() {
  const site = state.site || (() => { try { return new URL($('#url').value).hostname; } catch { return ''; } })();
  if (!site) return;
  const btn = $('#profileBtn');
  btn.disabled = true;
  $('#profile').innerHTML = `<p class="muted">Hindsight is reflecting on ${esc(site)}…</p>`;
  try {
    const r = await api(`/api/profile?site=${encodeURIComponent(site)}`);
    $('#profile').innerHTML = renderMarkdown(r.text || 'Nothing learned yet.');
  } catch (err) {
    $('#profile').innerHTML = `<p class="err">${esc(err.message)}</p>`;
  } finally { btn.disabled = false; }
}

// ---------- boot ----------
loadStatus();
api('/api/scans').then((scans) => {
  const last = scans.at(-1);
  if (last) { state.scan = last; $('#empty').hidden = true; renderScan(last); $('#url').value = last.url; }
}).catch(() => {});
