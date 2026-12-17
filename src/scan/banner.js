// Finds cookie banners and their clickable controls, in the page and its iframes.

export const REJECT_RE = /^(reject|decline|deny|refuse|disagree)( all)?( cookies)?$|reject all|decline all|deny all|refuse all|necessary only|only necessary|essential only|only essential|necessary cookies only|continue without (accepting|agreeing)|reject non-essential|i do not accept|do not consent|no,? thanks/i;
export const ACCEPT_RE = /^(accept|agree|allow|ok|okay|got it|i agree|i accept|yes)\b|accept all|allow all|accept & continue|accept and continue|agree and continue/i;
export const MANAGE_RE = /manage|settings|preferences|customi[sz]e|options|more choices|let me choose|choices|configure/i;

// Selectors of widely used consent platforms. ConsentKit (the demo vendor) is
// deliberately absent: the agent has to learn that banner.
export const CMP_REJECT_SELECTORS = [
  '#onetrust-reject-all-handler', '#CybotCookiebotDialogBodyButtonDecline', '#didomi-notice-disagree-button',
  '.cky-btn-reject', '.cmplz-deny', '.osano-cm-denyAll', '#truste-consent-required',
  'button[data-testid="uc-deny-all-button"]', '.fc-cta-do-not-consent'
];
export const CMP_ACCEPT_SELECTORS = [
  '#onetrust-accept-btn-handler', '#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '#didomi-notice-agree-button',
  '.cky-btn-accept', '.cmplz-accept', '.osano-cm-accept-all', 'button[data-testid="uc-accept-all-button"]', '.fc-cta-consent'
];

const KNOWN_CMPS = [
  [/cookielaw\.org|onetrust/i, 'OneTrust'], [/cookiebot/i, 'Cookiebot'], [/didomi/i, 'Didomi'],
  [/usercentrics/i, 'Usercentrics'], [/cookieyes|cky-/i, 'CookieYes'], [/consensu\.org|quantcast/i, 'Quantcast Choice'],
  [/trustarc|truste/i, 'TrustArc'], [/osano/i, 'Osano'], [/complianz|cmplz/i, 'Complianz'], [/consentkit/i, 'ConsentKit']
];

// Runs inside the page. Marks candidates with data-cp-idx so they can be clicked by locator.
function collectInPage(maxN) {
  const BANNER_ATTR = /cookie|consent|gdpr|privacy|cmp|onetrust|cookiebot|didomi|usercentrics|cky-|cmplz|osano|truste|qc-cmp|sp_message|fc-consent/i;
  const WORDS = /cookie|consent|privacy|tracking|personal data/i;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) !== 0;
  };
  document.querySelectorAll('[data-cp-idx]').forEach((el) => el.removeAttribute('data-cp-idx'));
  const pool = new Set(document.querySelectorAll('[id],[class],[role],[aria-label]'));
  // Fixed or sticky layers near the top of the DOM are where banners live.
  const walk = (el, depth) => { if (depth > 4) return; for (const c of el.children) { pool.add(c); walk(c, depth + 1); } };
  if (document.body) walk(document.body, 0);
  let roots = [];
  for (const el of pool) {
    if (!(el instanceof HTMLElement) || el === document.body) continue;
    const attrs = `${el.id} ${typeof el.className === 'string' ? el.className : ''} ${el.getAttribute('aria-label') || ''}`;
    const role = el.getAttribute('role');
    let match = BANNER_ATTR.test(attrs) || role === 'dialog' || role === 'alertdialog';
    if (!match) {
      const pos = getComputedStyle(el).position;
      match = pos === 'fixed' || pos === 'sticky';
    }
    if (!match || !visible(el)) continue;
    const text = (el.innerText || '').slice(0, 3000);
    if (!WORDS.test(text)) continue;
    if (!el.querySelector('button,a,[role=button],input[type=button],input[type=submit]')) continue;
    roots.push(el);
  }
  roots = roots.filter((r) => !roots.some((o) => o !== r && o.contains(r)));
  const sel = 'button,a,[role=button],input[type=button],input[type=submit]';
  const els = roots.flatMap((r) => [...r.querySelectorAll(sel)]).filter(visible).slice(0, maxN);
  const candidates = els.map((el, i) => {
    el.setAttribute('data-cp-idx', String(i));
    return {
      idx: i,
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.value || el.getAttribute('aria-label') || el.title || '').trim().replace(/\s+/g, ' ').slice(0, 80),
      id: el.id || '',
      href: el.tagName === 'A' ? (el.getAttribute('href') || '').slice(0, 80) : ''
    };
  });
  return {
    bannerVisible: roots.length > 0,
    bannerText: roots.map((r) => r.innerText).join(' ').replace(/\s+/g, ' ').slice(0, 500),
    rootIds: roots.map((r) => r.id || (typeof r.className === 'string' ? r.className.split(' ')[0] : r.tagName)).slice(0, 3),
    scripts: [...document.scripts].map((s) => s.src).filter(Boolean).slice(0, 60),
    candidates
  };
}

/** Observes the banner across all frames. Candidate ids are "frameIndex:idx". */
export async function observe(page, maxN = 30) {
  const frames = page.frames();
  const out = { bannerVisible: false, bannerText: '', rootIds: [], scripts: [], candidates: [] };
  for (let f = 0; f < frames.length; f++) {
    let r;
    try { r = await frames[f].evaluate(collectInPage, maxN); } catch { continue; }
    if (f === 0) out.scripts = r.scripts;
    if (!r.bannerVisible) continue;
    out.bannerVisible = true;
    out.bannerText = (out.bannerText + ' ' + r.bannerText).trim();
    out.rootIds.push(...r.rootIds);
    for (const c of r.candidates) out.candidates.push({ ...c, ref: `${f}:${c.idx}` });
  }
  out.cmp = detectCmp(out);
  return out;
}

export function detectCmp(obs) {
  const hay = `${obs.scripts.join(' ')} ${obs.rootIds.join(' ')}`;
  const hit = KNOWN_CMPS.find(([re]) => re.test(hay));
  return hit ? hit[1] : (obs.bannerVisible ? 'custom banner' : null);
}

export async function clickCandidate(page, cand) {
  const [f, idx] = cand.ref.split(':').map(Number);
  const frame = page.frames()[f];
  await frame.locator(`[data-cp-idx="${idx}"]`).first().click({ timeout: 4000 });
}

export async function clickFirstSelector(page, selectors) {
  for (const frame of page.frames()) {
    for (const s of selectors) {
      const loc = frame.locator(s).first();
      try {
        if (await loc.isVisible({ timeout: 200 })) { await loc.click({ timeout: 3000 }); return s; }
      } catch { /* try next */ }
    }
  }
  return null;
}

export const norm = (s) => (s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
