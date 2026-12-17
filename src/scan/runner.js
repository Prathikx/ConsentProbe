// Runs the page in clean browser contexts and records every request:
//   baseline: no interaction (what happens before any consent)
//   accept:   the visitor clicks Accept
//   reject:   the agent refuses cookies, then the page is reloaded
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { observe } from './banner.js';
import { navigateReject, acceptBanner } from './navigator.js';
import { summarizeHosts } from './classify.js';

const settle = async (page, ms = 1500) => {
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(ms);
};

async function scroll(page) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight / 2)).catch(() => {});
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
}

function capture(page, t0, state) {
  const records = [];
  const byReq = new WeakMap();
  page.on('request', (r) => {
    const rec = { url: r.url(), phase: state.phase, t: Date.now() - t0, type: r.resourceType() };
    records.push(rec);
    byReq.set(r, rec);
  });
  page.on('response', async (resp) => {
    try {
      const sc = await resp.headerValue('set-cookie');
      const rec = byReq.get(resp.request());
      if (sc && rec) rec.setCookie = sc;
    } catch { /* page closed */ }
  });
  return records;
}

export class Scanner {
  constructor({ shotsDir }) {
    this.shotsDir = shotsDir;
    mkdirSync(shotsDir, { recursive: true });
  }

  async open(showBrowser = false) {
    this.browser = await chromium.launch({ headless: true });
    this.visible = showBrowser ? await chromium.launch({ headless: false, slowMo: 300 }) : null;
  }

  async close() {
    await this.browser?.close().catch(() => {});
    await this.visible?.close().catch(() => {});
  }

  async newPage(visible = false) {
    const ctx = await (visible && this.visible ? this.visible : this.browser).newContext({ viewport: { width: 1280, height: 800 } });
    return { ctx, page: await ctx.newPage() };
  }

  /** Baseline run: also reports the banner and its vendor, used to recall memories. */
  async baseline(url, scanId) {
    const { ctx, page } = await this.newPage();
    const t0 = Date.now();
    const state = { phase: 'load' };
    const requests = capture(page, t0, state);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle(page);
    const obs = await observe(page);
    const shot = `${scanId}-banner.jpg`;
    await page.screenshot({ path: join(this.shotsDir, shot), type: 'jpeg', quality: 55 }).catch(() => {});
    await scroll(page);
    await page.waitForTimeout(1500);
    const cookies = await ctx.cookies();
    await ctx.close();
    const host = new URL(url).hostname;
    return {
      mode: 'baseline', requests, hosts: summarizeHosts(host, requests), cookies,
      banner: { visible: obs.bannerVisible, text: obs.bannerText, cmp: obs.cmp, controls: obs.candidates.map((c) => c.text).filter(Boolean) },
      shot
    };
  }

  async accept(url) {
    const { ctx, page } = await this.newPage();
    const t0 = Date.now();
    const state = { phase: 'load' };
    const requests = capture(page, t0, state);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle(page, 800);
    const res = await acceptBanner(page).catch(() => ({ ok: false }));
    state.phase = 'after';
    await settle(page, 1500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settle(page, 1800);
    await ctx.close();
    return { mode: 'accept', requests, hosts: summarizeHosts(new URL(url).hostname, requests), accepted: res };
  }

  async reject(url, { memoryPlans, llm, emit, scanId, showBrowser }) {
    const { ctx, page } = await this.newPage(showBrowser);
    const t0 = Date.now();
    const state = { phase: 'load' };
    const requests = capture(page, t0, state);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle(page, 800);
    const nav = await navigateReject(page, { memoryPlans, llm, emit }).catch((e) => ({ ok: false, via: 'error', steps: [], llmCalls: 0, reason: e.message }));
    // Everything from here on happens after the visitor refused.
    state.phase = 'after';
    await settle(page, 1500);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await settle(page, 1500);
    await scroll(page);
    await page.waitForTimeout(1800);
    const shot = `${scanId}-after-reject.jpg`;
    await page.screenshot({ path: join(this.shotsDir, shot), type: 'jpeg', quality: 55 }).catch(() => {});
    const cookies = await ctx.cookies();
    await ctx.close();
    return { mode: 'reject', requests, hosts: summarizeHosts(new URL(url).hostname, requests), cookies, nav, shot };
  }
}
