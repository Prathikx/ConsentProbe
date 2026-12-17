// The ConsentProbe agent loop:
//   observe (baseline) -> recall (Hindsight) -> act (accept / refuse) -> judge (findings,
//   team decisions, history, LLM explanations) -> retain (Hindsight) -> report.
import { buildFindings } from '../scan/findings.js';

const BEHAVIOUR_TEXT = {
  before_consent: 'tracks before consent',
  after_reject: 'keeps tracking after Reject',
  no_reject: 'offers no way to refuse',
  no_banner: 'runs without a consent banner'
};
const behaviourText = (bs = []) => bs.map((b) => BEHAVIOUR_TEXT[b] || b).join(' and ');
const DEFAULT_FIX = {
  before_consent: 'Load this script only after the visitor grants the matching consent category, inside the consent banner\'s decision callback.',
  after_reject: 'Check the visitor\'s choice before loading this vendor, and do not load it when consent is refused.',
  no_reject: 'Add a “Reject all” option on the first layer of the banner, as prominent as “Accept all”.',
  no_banner: 'Add a consent banner and hold non-essential scripts until the visitor decides.'
};
const DECISION_STATUS = { approved: 'approved', false_positive: 'false_positive', violation: 'violation' };

export const fmtDay = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '');
const short = (t, n = 140) => (t.length > n ? t.slice(0, n - 1) + '…' : t);

function dedupe(memories) {
  const seen = new Set();
  return memories.filter((m) => (seen.has(m.id) ? false : seen.add(m.id)));
}

/** Reads recalled memories into what the agent can act on. */
function brief(memories, site, cmp) {
  const plans = new Map();
  const decisions = new Map();
  const fixes = [];
  const known = new Map();
  for (const m of memories) {
    const md = m.metadata || {};
    const at = md.at || m.at || null;
    if (md.kind === 'navigation' && md.path) {
      let labels;
      try { labels = JSON.parse(md.path); } catch { continue; }
      if (!Array.isArray(labels) || !labels.length) continue;
      const sameSite = md.site === site;
      const sameCmp = cmp && md.cmp && md.cmp === cmp && cmp !== 'custom banner';
      if (!sameSite && !sameCmp) continue;
      const k = JSON.stringify(labels);
      const score = sameSite ? 2 : 1;
      if (!plans.has(k) || plans.get(k).score < score) {
        plans.set(k, { labels, score, memoryId: m.id, source: sameSite ? `learned on ${site}${at ? ', ' + fmtDay(at) : ''}` : `learned on ${md.site}, same ${md.cmp} banner` });
      }
    } else if (md.kind === 'decision' && md.vendor) {
      if (md.scope !== 'team' && md.site !== site) continue;
      const prev = decisions.get(md.vendor);
      if (!prev || (at || '') > (prev.at || '')) decisions.set(md.vendor, { ...md, at, memoryId: m.id, text: m.text });
    } else if (md.kind === 'fix') {
      if (!fixes.some((f) => f.at === at && f.vendor === md.vendor)) fixes.push({ ...md, at, memoryId: m.id, text: m.text });
    } else if (md.kind === 'finding' && md.site === site && md.vendor) {
      const prev = known.get(md.vendor);
      const first = md.first_seen || at;
      if (!prev || (first || '') < (prev.firstSeen || '')) known.set(md.vendor, { firstSeen: first, memoryId: m.id, text: m.text });
    }
  }
  return { plans: [...plans.values()].sort((a, b) => b.score - a.score).slice(0, 2), decisions, fixes, known };
}

export async function runAgentScan({ url, useMemory = true, showBrowser = false, release = null, memory, llm, scanner, store, emit }) {
  const started = Date.now();
  const now = new Date().toISOString();
  const today = fmtDay(now);
  const u = new URL(url);
  const site = u.hostname;
  const id = `scan-${Date.now().toString(36)}`;
  const memOn = Boolean(useMemory && memory.ready);
  const llmBefore = llm.calls;
  const step = (phase, text, kind = 'info', extra = {}) => emit({ type: 'step', phase, kind, text, ...extra });

  await scanner.open(showBrowser);
  let scan;
  try {
    // 1. Observe: a clean visit with no interaction.
    step('scan', `Opening ${u.host} as a new visitor and touching nothing`);
    const baseline = await scanner.baseline(url, id);
    const cmp = baseline.banner.cmp;
    const thirdParty = [...new Set(baseline.hosts.filter((h) => h.thirdParty).map((h) => h.host))];
    step('scan', baseline.banner.visible
      ? `Found a consent banner (${cmp}) offering ${baseline.banner.controls.slice(0, 4).map((c) => `“${c}”`).join(', ')}`
      : 'No consent banner appeared', baseline.banner.visible ? 'ok' : 'warn');

    // 2. Recall: what do we already know about this site, its banner and its vendors?
    let recalled = [];
    let briefing = { plans: [], decisions: new Map(), fixes: [], known: new Map() };
    if (memOn) {
      step('recall', `Recalling what I know about ${site} from Hindsight`, 'memory');
      const label = (arr, usedFor) => arr.map((m) => ({ ...m, usedFor }));
      const [nav, dec, hist] = await Promise.all([
        memory.recall(`How do I refuse non-essential cookies on ${site}? Its banner is ${cmp || 'unknown'}. Which buttons worked before?`),
        memory.recall(`Team decisions about third-party vendors: approved essential vendors, hosts that are not trackers, confirmed violations. Vendors seen: ${thirdParty.join(', ') || 'none'}`),
        memory.recall(`Consent findings, fixes and scan history for ${site} and for these vendors: ${thirdParty.join(', ') || 'none'}`)
      ]);
      recalled = dedupe([...label(nav, 'navigation'), ...label(dec, 'decisions'), ...label(hist, 'history')]);
      briefing = brief(recalled, site, cmp);

      // If memories describe a path but carry no structured copy of it, let the LLM read the notes.
      if (!briefing.plans.length && llm.available) {
        const notes = recalled.filter((m) => /reject|refus|click/i.test(m.text) && (m.text.includes(site) || (cmp && m.text.includes(cmp))));
        if (notes.length) {
          const labels = await llm.planFromMemory({ site, cmp, memories: notes.slice(0, 6) });
          if (labels.length) briefing.plans.push({ labels, source: 'read from memory notes', memoryId: notes[0].id });
        }
      }
      if (!recalled.length) step('recall', 'No memories yet. This is the first time I see this site.', 'memory');
      else {
        step('recall', `Recalled ${recalled.length} memories`, 'memory', {
          memories: recalled.slice(0, 5).map((m) => ({ text: short(m.text, 160), date: m.date, usedFor: m.usedFor }))
        });
        if (briefing.plans.length) step('recall', `I know how to refuse this banner: ${briefing.plans[0].labels.map((l) => `“${l}”`).join(' → ')} (${briefing.plans[0].source})`, 'memory');
        if (briefing.decisions.size) step('recall', `I remember ${briefing.decisions.size} team decision${briefing.decisions.size > 1 ? 's' : ''} about vendors on this site`, 'memory');
      }
    } else {
      step('recall', useMemory ? `Memory is offline (${memory.error || 'not connected'}), so I start from zero` : 'Memory is switched off for this scan, so I start from zero', 'warn');
    }

    // 3. Act: accept in one clean browser, refuse in another.
    step('scan', 'Clicking “Accept” in a second clean browser and refusing cookies in a third');
    const [accept, reject] = await Promise.all([
      scanner.accept(url),
      scanner.reject(url, { memoryPlans: briefing.plans, llm, emit: (e) => step('nav', e.text, e.kind), scanId: id, showBrowser })
    ]);
    const nav = reject.nav;
    step('nav', nav.ok
      ? `Refused cookies in ${nav.steps.length} click${nav.steps.length === 1 ? '' : 's'} via ${nav.via === 'memory' ? 'memory' : nav.via}, ${nav.llmCalls} LLM call${nav.llmCalls === 1 ? '' : 's'}, ${(nav.ms / 1000).toFixed(1)} s`
      : `Could not refuse cookies: ${nav.reason}`, nav.ok ? 'ok' : 'warn');

    // 4. Judge.
    const { findings, okAfterAccept } = buildFindings({ baseline, accept, reject });
    const requestCount = baseline.requests.length + accept.requests.length + reject.requests.length;
    step('analyze', `Captured ${requestCount} requests across the three visits; ${findings.length} problem${findings.length === 1 ? '' : 's'} to judge`);

    const prev = memOn ? store.lastWithMemory(site) : null;
    for (const f of findings) {
      const d = f.host && briefing.decisions.get(f.host);
      if (d && DECISION_STATUS[d.decision]) {
        f.status = DECISION_STATUS[d.decision];
        f.basis = { kind: 'decision', decision: d.decision, scope: d.scope, memoryId: d.memoryId, text: d.text, date: d.at };
        const what = d.decision === 'approved' ? 'approved vendor' : d.decision === 'false_positive' ? 'not a tracker' : 'confirmed violation';
        step('triage', `${f.vendor}: ${what}, from a team decision on ${fmtDay(d.at)}${d.scope === 'team' ? ' (applies to all our sites)' : ''}`, 'memory');
      }
      if (memOn) {
        const prevF = prev?.findings.find((x) => x.key === f.key);
        const k = (f.host && briefing.known.get(f.host)) || (prevF ? { firstSeen: prevF.firstSeen || prev.at } : null);
        f.isNew = !k;
        f.firstSeen = k?.firstSeen || now;
      }
    }

    const open = (s) => s === 'violation' || s === 'needs_review';
    const resolvedMap = new Map();
    if (memOn) {
      for (const pf of prev?.findings || []) {
        if (pf.host && open(pf.status) && !findings.some((f) => f.key === pf.key)) resolvedMap.set(pf.host, { host: pf.host, vendor: pf.vendor, behaviours: pf.behaviours, title: pf.title, since: pf.firstSeen });
      }
      for (const [host, k] of briefing.known) {
        if (!findings.some((f) => f.host === host) && !resolvedMap.has(host) && !briefing.decisions.has(host)) {
          resolvedMap.set(host, { host, vendor: host, behaviours: [], title: k.text, since: k.firstSeen });
        }
      }
    }
    const resolved = [...resolvedMap.values()];
    const fresh = findings.filter((f) => f.isNew);
    if (memOn && prev) {
      if (fresh.length) step('triage', `New since the last scan: ${fresh.map((f) => f.vendor).join(', ')}`, 'warn');
      if (resolved.length) step('triage', `Fixed since the last scan: ${resolved.map((r) => r.vendor).join(', ')}`, 'ok');
    }

    // Explanations and fixes, grounded in remembered fixes when there are any.
    if (llm.available && findings.length) {
      step('triage', memOn && briefing.fixes.length
        ? `Asking the LLM to explain each problem, with ${briefing.fixes.length} fix${briefing.fixes.length > 1 ? 'es' : ''} the team made before`
        : 'Asking the LLM to explain each problem', 'think');
      const mems = memOn ? recalled.slice(0, 30) : [];
      const out = await llm.triage({ site, findings, memories: mems });
      if (out?.error) step('triage', `LLM unavailable (${short(out.error, 80)}); using built-in explanations`, 'warn');
      for (const it of out?.items || []) {
        const f = findings.find((x) => x.key === it.key);
        if (!f) continue;
        f.explanation = it.explanation || f.explanation;
        f.fix = it.fix || f.fix;
        const fm = it.fixMemoryId && mems.find((m) => m.id === it.fixMemoryId);
        if (fm) f.fixBasis = { memoryId: fm.id, text: fm.text, date: fm.at };
        // Only a real team decision about this exact vendor may change a finding's status.
        const dm = !f.basis && it.decision && it.decisionMemoryId && mems.find((m) => m.id === it.decisionMemoryId);
        if (dm && dm.metadata?.kind === 'decision' && f.host && dm.text.toLowerCase().includes(f.host) && DECISION_STATUS[it.decision]) {
          f.status = DECISION_STATUS[it.decision];
          f.basis = { kind: 'decision', decision: it.decision, memoryId: dm.id, text: dm.text, date: dm.at };
        }
      }
    }
    for (const f of findings) {
      // Approved vendors and false positives need no fix.
      if (f.status === 'approved' || f.status === 'false_positive') {
        f.fix = null;
        f.fixBasis = null;
        f.explanation = f.explanation || `${f.host} is on the team's approved list, so it is allowed to load.`;
        continue;
      }
      if (!f.fixBasis && memOn) {
        const fx = briefing.fixes.find((x) => x.vendor === f.host) || briefing.fixes.find((x) => f.behaviours.includes(x.behaviour));
        if (fx) {
          f.fixBasis = { memoryId: fx.memoryId, text: fx.text, date: fx.at };
          f.fix = f.fix || `Do what fixed ${fx.vendor}${fx.site && fx.site !== site ? ' on ' + fx.site : ''}: ${fx.note}`;
        }
      }
      f.fix = f.fix || DEFAULT_FIX[f.behaviours[0]];
      f.explanation = f.explanation || `${f.categoryLabel || 'Third-party'} vendor ${f.host || ''} ${behaviourText(f.behaviours)}${f.identifiers?.length ? `, sending ${f.identifiers.join(', ')}` : ''}.`;
    }
    if (fresh.length && memOn) for (const f of fresh) if (f.fixBasis) step('triage', `Suggested fix for ${f.vendor} comes from memory: ${short(f.fixBasis.text, 120)}`, 'memory');

    const metrics = {
      durationMs: Date.now() - started,
      navOk: nav.ok, navVia: nav.via, navSteps: nav.steps.length, navLlmCalls: nav.llmCalls, navMs: nav.ms,
      llmCalls: llm.calls - llmBefore,
      memoriesRecalled: recalled.length,
      autoHandled: findings.filter((f) => f.basis?.kind === 'decision').length,
      needsAttention: findings.filter((f) => !f.basis && (memOn ? f.isNew : true)).length,
      openIssues: findings.filter((f) => open(f.status)).length,
      newIssues: memOn ? fresh.length : null,
      resolved: resolved.length,
      requests: requestCount,
      thirdPartyHosts: new Set([...baseline.hosts, ...accept.hosts, ...reject.hosts].filter((h) => h.thirdParty).map((h) => h.host)).size
    };

    scan = {
      id, site, url, at: now, memory: memOn, release,
      banner: baseline.banner, nav: { ok: nav.ok, via: nav.via, steps: nav.steps, llmCalls: nav.llmCalls, ms: nav.ms, reason: nav.reason || null },
      findings, resolved, okAfterAccept,
      recalled: recalled.map((m) => ({ id: m.id, text: m.text, date: m.date, usedFor: m.usedFor, kind: m.metadata?.kind || m.type })),
      metrics, shots: { banner: baseline.shot, afterReject: reject.shot }, retained: 0, retaining: memOn
    };
    store.add(scan);
    emit({ type: 'result', scan });

    // 5. Retain: save what was learned so the next scan starts smarter.
    if (memOn) {
      const items = [];
      if (nav.ok && nav.steps.length) {
        const labels = nav.steps.map((s) => s.text);
        items.push({
          content: `On ${site}, the cookie consent banner (${cmp}) was refused by clicking ${labels.map((l) => `"${l}"`).join(' then ')}. The banner closed and the refusal was saved. Verified on ${today}.`,
          context: 'consent banner navigation',
          metadata: { kind: 'navigation', site, cmp, path: JSON.stringify(labels), at: now },
          tags: [`site:${site}`, `cmp:${cmp}`, 'kind:navigation']
        });
      }
      for (const f of fresh) {
        if (!f.host) continue;
        items.push({
          content: `First detected on ${today} on ${site}: ${f.vendor} (${f.host}, ${f.categoryLabel}) ${behaviourText(f.behaviours)}${f.identifiers.length ? `, sending ${f.identifiers.join(', ')}` : ''}.`,
          context: 'consent finding',
          metadata: { kind: 'finding', site, vendor: f.host, status: f.status, behaviours: f.behaviours.join(','), first_seen: now, at: now },
          tags: [`site:${site}`, `vendor:${f.host}`, 'kind:finding']
        });
      }
      for (const r of resolved) {
        items.push({
          content: `On ${today}, ${r.vendor} (${r.host}) no longer ${behaviourText(r.behaviours) || 'shows its earlier consent problem'} on ${site}. The earlier consent issue is resolved.`,
          context: 'consent issue resolved',
          metadata: { kind: 'resolution', site, vendor: r.host, at: now },
          tags: [`site:${site}`, `vendor:${r.host}`, 'kind:resolution']
        });
      }
      const counts = (s) => findings.filter((f) => f.status === s);
      items.push({
        content: `Consent scan of ${site} on ${today}${release ? ` (release ${release}.0)` : ''}: ${counts('violation').length} violations (${counts('violation').map((f) => f.host || f.title).join(', ') || 'none'}), ${counts('needs_review').length} awaiting review, ${counts('approved').length} approved by team decision. ${okAfterAccept.length} vendors correctly waited for consent.`,
        context: 'consent scan summary',
        metadata: { kind: 'scan', site, scan_id: id, at: now },
        tags: [`site:${site}`, 'kind:scan']
      });
      step('retain', `Saving ${items.length} new memories to Hindsight so the next scan starts smarter`, 'memory');
      try {
        scan.retained = await memory.retainMany(items);
        step('retain', `Memory updated: ${scan.retained} memories saved`, 'ok');
      } catch (e) {
        step('retain', `Could not save memories: ${short(e.message || String(e), 120)}`, 'warn');
      }
      scan.retaining = false;
      store.save();
      emit({ type: 'retained', scanId: id, retained: scan.retained });
    }
    return scan;
  } finally {
    await scanner.close();
  }
}

/** Memory text for a team decision made in the dashboard. */
export function decisionMemory({ site, finding, decision, scope, note, by }) {
  const now = new Date().toISOString();
  const who = by || 'the privacy team';
  const where = scope === 'team' ? 'on all of our websites' : `on ${site}`;
  const vendor = `${finding.vendor}${finding.vendor !== finding.host ? ` (${finding.host})` : ''}`;
  const text = {
    approved: `Team decision on ${fmtDay(now)} by ${who}: ${vendor} is an APPROVED essential vendor ${where}. It may load without optional consent. Reason: ${note || 'not given'}.`,
    false_positive: `Team decision on ${fmtDay(now)} by ${who}: ${finding.host} is NOT a tracker (false positive) ${where}. Reason: ${note || 'not given'}.`,
    violation: `Team decision on ${fmtDay(now)} by ${who}: ${vendor} ${behaviourText(finding.behaviours)} on ${site}. This is a CONFIRMED consent violation to fix. ${note ? 'Note: ' + note : ''}`.trim()
  }[decision];
  return {
    content: text,
    context: 'team decision about a vendor',
    metadata: { kind: 'decision', decision, scope: scope === 'team' ? 'team' : 'site', vendor: finding.host, site, note: note || '', at: now },
    tags: [`vendor:${finding.host}`, `site:${site}`, 'kind:decision']
  };
}

export function fixMemory({ site, item, note, by }) {
  const now = new Date().toISOString();
  return {
    content: `Fix recorded on ${fmtDay(now)} by ${by || 'the privacy team'} for ${site}: ${item.vendor} (${item.host}) stopped ${behaviourText(item.behaviours) || 'its consent problem'} after this change: ${note}`,
    context: 'fix for a consent issue',
    metadata: { kind: 'fix', site, vendor: item.host, behaviour: (item.behaviours || [])[0] || '', note, at: now },
    tags: [`vendor:${item.host}`, `site:${site}`, 'kind:fix']
  };
}
