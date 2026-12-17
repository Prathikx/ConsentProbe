// Classifies captured network traffic: first or third party, known tracker
// category, and whether the request carries an identifier.
import { readFileSync } from 'node:fs';
import { getDomain } from 'tldts';

const { domains } = JSON.parse(readFileSync(new URL('../data/trackers.json', import.meta.url), 'utf8'));
const suffixes = Object.keys(domains).sort((a, b) => b.length - a.length);

/** Registrable "site" of a host. *.localhost hosts use the label before "localhost". */
export function siteKey(host) {
  host = (host || '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) {
    const parts = host.split('.');
    return parts.length >= 2 ? parts[parts.length - 2] + '.localhost' : host;
  }
  return getDomain(host) || host;
}

export function lookupVendor(host) {
  host = (host || '').toLowerCase();
  const hit = suffixes.find((s) => host === s || host.endsWith('.' + s));
  if (!hit) return null;
  const [vendor, category] = domains[hit];
  return { vendor, category, domain: hit };
}

const ID_PARAM = /^(uid|cid|_?fbp|fbclid|gclid|client_?id|user_?id|vid|sid|visitor_?id|anon(ymous)?_?id|device_?id|_ga|tid|ssid|session_?id)$/i;
const TRACKING_COOKIE = /^(_ga|_gid|_gcl_|_fbp|_fbc|_hj|_clck|_clsk|mp_|ajs_|amp_|_ins_id|adn_uid|hm_vid|chat_sid|ins_srv|IDE|NID|MUID|ANID)/i;

function looksLikeId(v) {
  if (!v || v.length < 8 || v.length > 200) return false;
  if (/^\d{10,13}$/.test(v)) return false; // timestamps
  if (/^https?:/i.test(v)) return false;
  return /^[A-Za-z0-9._\-]+$/.test(v) && /[a-z]/i.test(v) && /\d/.test(v);
}

/** Identifiers carried in a request URL (query parameters that look like IDs). */
export function identifiersInUrl(url) {
  try {
    const u = new URL(url);
    const out = [];
    for (const [k, v] of u.searchParams) {
      if (ID_PARAM.test(k) || (looksLikeId(v) && !/^(url|src|ref|ev|event|page|v|ver|t)$/i.test(k))) out.push(`${k}=${v.slice(0, 24)}`);
    }
    return out;
  } catch { return []; }
}

export function isTrackingCookieName(name) { return TRACKING_COOKIE.test(name || ''); }

/**
 * Turns raw captured requests of one run into per-host records.
 * @param {string} pageHost host of the scanned page
 * @param {Array<{url:string, phase:string, t:number, setCookie?:string, type?:string}>} requests
 */
export function summarizeHosts(pageHost, requests) {
  const first = siteKey(pageHost);
  const hosts = new Map();
  for (const r of requests) {
    let host;
    try { host = new URL(r.url).hostname.toLowerCase(); } catch { continue; }
    if (!/^https?:/.test(r.url)) continue;
    const thirdParty = siteKey(host) !== first;
    const vendor = lookupVendor(host);
    const rec = hosts.get(host) || { host, thirdParty, vendor: vendor?.vendor || null, category: vendor?.category || null, phases: new Set(), identifiers: new Set(), cookies: new Set(), samples: [], firstSeen: { } };
    rec.phases.add(r.phase);
    for (const id of identifiersInUrl(r.url)) rec.identifiers.add(id);
    if (r.setCookie) for (const c of r.setCookie.split(/\n/)) { const n = c.split('=')[0].trim(); if (n) rec.cookies.add(n); }
    if (rec.samples.length < 3) rec.samples.push({ url: r.url.slice(0, 220), phase: r.phase, t: r.t, type: r.type });
    if (rec.firstSeen[r.phase] == null || r.t < rec.firstSeen[r.phase]) rec.firstSeen[r.phase] = r.t;
    hosts.set(host, rec);
  }
  return [...hosts.values()].map((h) => ({ ...h, phases: [...h.phases], identifiers: [...h.identifiers], cookies: [...h.cookies] }));
}

/** A host counts as tracking when it is a known tracker, or an unknown third party carrying an identifier. */
export function trackingKind(h) {
  if (h.category === 'consent_platform') return null;
  if (h.category) return 'known';
  if (h.thirdParty && (h.identifiers.length || h.cookies.length)) return 'unknown';
  return null;
}
