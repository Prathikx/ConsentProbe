// Local scan history for the dashboard (the agent's knowledge lives in Hindsight).
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = join(dir, 'scans.json');
    mkdirSync(dir, { recursive: true });
    this.scans = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : [];
  }

  save() { writeFileSync(this.file, JSON.stringify(this.scans, null, 2)); }

  add(scan) { this.scans.push(scan); this.save(); return scan; }

  get(id) { return this.scans.find((s) => s.id === id); }

  list(site) { return this.scans.filter((s) => !site || s.site === site).sort((a, b) => a.at.localeCompare(b.at)); }

  lastWithMemory(site) { return this.list(site).filter((s) => s.memory).at(-1) || null; }

  sites() {
    const by = new Map();
    for (const s of this.list()) by.set(s.site, { site: s.site, url: s.url, scans: (by.get(s.site)?.scans || 0) + 1, last: s.at, open: s.metrics.openIssues });
    return [...by.values()];
  }

  updateFinding(scanId, key, patch) {
    const s = this.get(scanId);
    const f = s?.findings.find((x) => x.key === key);
    if (!f) return null;
    Object.assign(f, patch);
    this.save();
    return f;
  }

  reset() {
    this.scans = [];
    this.save();
    const shots = join(this.dir, 'shots');
    if (existsSync(shots)) rmSync(shots, { recursive: true, force: true });
    mkdirSync(shots, { recursive: true });
  }
}
