// Smoke test: scans the demo sites without memory or an LLM and prints the findings.
// Usage: node scripts/smoke-scan.js [release]
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startDemoSites, setShopRelease } from '../demo-sites/server.js';
import { Scanner } from '../src/scan/runner.js';
import { buildFindings } from '../src/scan/findings.js';

const release = Number(process.argv[2] || 1);
const port = Number(process.env.DEMO_PORT || 4400);
const server = await startDemoSites(port);
setShopRelease(release);
const scanner = new Scanner({ shotsDir: join(tmpdir(), 'consentprobe-smoke') });
await scanner.open(false);
try {
  for (const url of [`http://shop.localhost:${port}/`, `http://news.localhost:${port}/`]) {
    const t = Date.now();
    const baseline = await scanner.baseline(url, 'smoke');
    const [accept, reject] = await Promise.all([
      scanner.accept(url),
      scanner.reject(url, { memoryPlans: [], llm: null, emit: (e) => console.log('   ·', e.text), scanId: 'smoke' })
    ]);
    const { findings, okAfterAccept } = buildFindings({ baseline, accept, reject });
    console.log(`\n${url} (release ${release}) in ${Date.now() - t} ms`);
    console.log('  banner:', baseline.banner.visible, baseline.banner.cmp, baseline.banner.controls);
    console.log('  reject nav:', reject.nav.ok, reject.nav.via, reject.nav.steps.map((s) => s.text), reject.nav.reason || '');
    for (const f of findings) console.log(`  [${f.status}] ${f.title} | ids: ${f.identifiers.join(', ')} | cookies: ${f.cookies.join(', ')}`);
    console.log('  ok after accept:', okAfterAccept.map((o) => o.host).join(', ') || '(none)');
  }
} finally {
  await scanner.close();
  server.close();
}
