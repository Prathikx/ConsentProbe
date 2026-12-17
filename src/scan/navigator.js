// The agent that refuses cookies like a visitor would. It tries, in order:
//   1. paths it remembers (from Hindsight) for this site or this banner vendor,
//   2. well-known consent-platform buttons and "reject" wording,
//   3. the LLM, which reads the visible controls and picks the next click.
import { observe, clickCandidate, clickFirstSelector, REJECT_RE, ACCEPT_RE, MANAGE_RE, CMP_REJECT_SELECTORS, CMP_ACCEPT_SELECTORS, norm } from './banner.js';

const pause = (page, ms) => page.waitForTimeout(ms);

function findLabel(cands, label) {
  const want = norm(label);
  return cands.find((c) => norm(c.text) === want) || cands.find((c) => want && norm(c.text).includes(want)) || null;
}

async function executePlan(page, labels, steps) {
  for (const label of labels) {
    const obs = await observe(page);
    const c = findLabel(obs.candidates, label);
    if (!c) return { ok: false, reason: `no control labelled "${label}"` };
    await clickCandidate(page, c);
    steps.push({ text: c.text, via: 'memory' });
    await pause(page, 600);
  }
  const after = await observe(page);
  return after.bannerVisible ? { ok: false, reason: 'banner still open after the remembered clicks' } : { ok: true };
}

/**
 * @returns {Promise<{ok:boolean, via:string, steps:Array, llmCalls:number, ms:number, cmp:string|null, reason?:string}>}
 */
export async function navigateReject(page, { memoryPlans = [], llm, emit = () => {}, maxSteps = 6 } = {}) {
  const t0 = Date.now();
  const steps = [];
  let llmCalls = 0;
  const first = await observe(page);
  const cmp = first.cmp;
  const done = (ok, via, reason) => ({ ok, via, steps, llmCalls, ms: Date.now() - t0, cmp, reason });
  if (!first.bannerVisible) return done(false, 'none', 'no consent banner found');

  // 1. Remembered paths.
  for (const plan of memoryPlans) {
    emit({ kind: 'memory', text: `Using the path I remember (${plan.source}): ${plan.labels.map((l) => `“${l}”`).join(' → ')}` });
    const res = await executePlan(page, plan.labels, steps);
    if (res.ok) return done(true, 'memory');
    emit({ kind: 'warn', text: `That path didn't work here (${res.reason}). Exploring instead.` });
    steps.length = 0;
    await page.reload({ waitUntil: 'domcontentloaded' });
    await pause(page, 1200);
  }

  // 2 and 3. Explore.
  const tried = new Set();
  let rejected = false;
  for (let i = 0; i < maxSteps; i++) {
    const obs = await observe(page);
    if (!obs.bannerVisible) return rejected ? done(true, steps.some((s) => s.via.startsWith('LLM')) ? 'llm' : 'heuristic') : done(false, 'explore', 'banner closed without a refusal');

    const viaSel = await clickFirstSelector(page, CMP_REJECT_SELECTORS);
    if (viaSel) {
      steps.push({ text: viaSel, via: 'known consent platform' });
      emit({ kind: 'act', text: `Clicked the platform's standard reject button (${viaSel})` });
      rejected = true;
      await pause(page, 700);
      continue;
    }

    let pick = obs.candidates.find((c) => c.text && REJECT_RE.test(c.text) && !tried.has(norm(c.text)));
    let via = 'reject wording';
    let isReject = !!pick;
    if (!pick && llm?.available) {
      llmCalls++;
      emit({ kind: 'think', text: `No reject button in view. Asking the LLM which of ${obs.candidates.length} controls gets closer to refusing cookies…` });
      const d = await llm.pickControl({ bannerText: obs.bannerText, candidates: obs.candidates, steps });
      if (d && d.action === 'click' && obs.candidates[d.index]) {
        pick = obs.candidates[d.index];
        via = `LLM: ${d.reason || 'best next step'}`;
        isReject = !!d.isReject || (pick && REJECT_RE.test(pick.text));
      }
    }
    if (!pick) {
      pick = obs.candidates.find((c) => c.text && MANAGE_RE.test(c.text) && !ACCEPT_RE.test(c.text) && !tried.has(norm(c.text)));
      via = 'settings wording';
    }
    if (!pick || ACCEPT_RE.test(pick.text)) return done(false, 'explore', 'could not find a way to refuse');

    await clickCandidate(page, pick);
    tried.add(norm(pick.text));
    steps.push({ text: pick.text, via });
    emit({ kind: 'act', text: `Clicked “${pick.text}” (${via})` });
    if (isReject) rejected = true;
    await pause(page, 700);
  }
  const end = await observe(page);
  return !end.bannerVisible && rejected ? done(true, llmCalls ? 'llm' : 'heuristic') : done(false, 'explore', 'step limit reached');
}

export async function acceptBanner(page) {
  const viaSel = await clickFirstSelector(page, CMP_ACCEPT_SELECTORS);
  if (viaSel) return { ok: true, text: viaSel };
  const obs = await observe(page);
  const c = obs.candidates.find((x) => x.text && ACCEPT_RE.test(x.text) && !REJECT_RE.test(x.text));
  if (!c) return { ok: false };
  await clickCandidate(page, c);
  return { ok: true, text: c.text };
}
