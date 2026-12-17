// Turns the three runs into findings: one per tracking host, plus site-level problems.
import { trackingKind, siteKey } from './classify.js';

export const BEHAVIOUR = {
  before_consent: {
    label: 'Before consent',
    law: 'An identifier is sent before the visitor makes any choice. DPDP Act s.6 asks for consent through a clear affirmative action before processing that relies on consent.'
  },
  after_reject: {
    label: 'After Reject',
    law: 'The visitor refused, yet an identifier is still sent. Processing that relies on consent cannot continue once it has been refused (DPDP Act s.6).'
  },
  no_reject: {
    label: 'No way to refuse',
    law: 'No refusal option was found. DPDP Act s.6(4) expects withdrawing consent to be as easy as giving it; India\'s 2023 dark-pattern guidelines also cover this.'
  },
  no_banner: {
    label: 'No consent banner',
    law: 'Trackers run but no consent request was found.'
  }
};

const CATEGORY = {
  analytics: 'Analytics', advertising: 'Advertising', session_recording: 'Session recording',
  attribution: 'Attribution', tag_manager: 'Tag manager', social: 'Social'
};
export const categoryLabel = (c) => CATEGORY[c] || 'Unknown third party';

export function buildFindings({ baseline, accept, reject }) {
  // One finding per vendor domain, so c.clarity.ms and scripts.clarity.ms become one "clarity.ms".
  const map = new Map();
  const touch = (h, behaviour, run) => {
    const kind = trackingKind(h);
    if (!kind) return;
    const domain = siteKey(h.host);
    const f = map.get(domain) || {
      key: domain, host: domain, subdomains: new Set(), vendor: h.vendor || domain, category: h.category, categoryLabel: categoryLabel(h.category),
      kind, behaviours: [], identifiers: new Set(), cookies: new Set(), evidence: []
    };
    f.subdomains.add(h.host);
    if (kind === 'known' && f.kind !== 'known') Object.assign(f, { kind, vendor: h.vendor, category: h.category, categoryLabel: categoryLabel(h.category) });
    if (!f.behaviours.includes(behaviour)) f.behaviours.push(behaviour);
    h.identifiers.forEach((x) => f.identifiers.add(x));
    h.cookies.forEach((x) => f.cookies.add(x));
    const sample = h.samples.find((s) => (behaviour === 'after_reject' ? s.phase === 'after' : true));
    if (sample && f.evidence.length < 3) f.evidence.push({ run, phase: sample.phase, url: sample.url, t: sample.t });
    map.set(domain, f);
  };

  for (const h of baseline.hosts) touch(h, 'before_consent', 'No action');
  for (const h of reject.hosts) if (h.phases.includes('after')) touch(h, 'after_reject', 'After Reject');

  const findings = [...map.values()].map((f) => ({
    ...f,
    subdomains: [...f.subdomains],
    identifiers: [...f.identifiers].slice(0, 4),
    cookies: [...f.cookies].slice(0, 4),
    severity: f.kind === 'known' ? 'high' : 'medium',
    title: `${f.vendor === f.host ? f.host : f.vendor} ${f.behaviours.map((b) => (b === 'before_consent' ? 'tracks before consent' : 'keeps tracking after Reject')).join(' and ')}`,
    law: f.behaviours.map((b) => BEHAVIOUR[b].law),
    // Known trackers are violations by default; unknown third parties need a human call.
    status: f.kind === 'known' ? 'violation' : 'needs_review',
    basis: null
  }));

  const anyTracking = findings.length > 0;
  if (!baseline.banner.visible && anyTracking) {
    findings.unshift({ key: 'site:no-banner', host: null, vendor: 'Consent banner', kind: 'site', behaviours: ['no_banner'], title: 'No consent banner, but trackers run', severity: 'high', status: 'violation', law: [BEHAVIOUR.no_banner.law], identifiers: [], cookies: [], evidence: [], basis: null });
  } else if (baseline.banner.visible && !reject.nav.ok) {
    findings.unshift({ key: 'site:no-reject', host: null, vendor: 'Consent banner', kind: 'site', behaviours: ['no_reject'], title: 'The agent could not find a way to refuse cookies', severity: 'high', status: 'needs_review', law: [BEHAVIOUR.no_reject.law], identifiers: [], cookies: [], evidence: [], basis: null, note: reject.nav.reason });
  }

  // Trackers that wait for consent: worth showing as working correctly.
  const flagged = new Set(findings.map((f) => f.host));
  const ok = new Map();
  for (const h of accept.hosts) {
    const d = siteKey(h.host);
    if (trackingKind(h) && !flagged.has(d) && !ok.has(d)) ok.set(d, { host: d, vendor: h.vendor || d, categoryLabel: categoryLabel(h.category) });
  }
  const okAfterAccept = [...ok.values()];

  return { findings, okAfterAccept };
}
