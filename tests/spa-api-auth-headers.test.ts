import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// WP-SEC-01: every SPA fetch to a gated endpoint must send authHeaders(). Allowlist = reviewed exceptions only.
const root = join(__dirname, '..');
const files = (dir: string): string[] => readdirSync(join(root, dir)).flatMap(n => {
  const rel = `${dir}/${n}`;
  return statSync(join(root, rel)).isDirectory() ? files(rel) : /\.tsx?$/.test(n) && !/\.test\./.test(n) ? [rel] : [];
});
const ALLOW: Record<string, string> = {
  'src/pages/Settings.tsx::/api/crm?target=automation&action=run': 'cron-proof route (CRON_SECRET), exempt from the session gate; tracked as an open owner question',
};
function calls(text: string) {
  const out: { url: string; text: string }[] = [];
  const re = /fetch\(\s*(['"`])(\/api\/(?:contacts|crm|tasks)[^'"`]*)\1/g;
  for (const m of text.matchAll(re)) {
    let depth = 0, i = text.indexOf('(', m.index!);
    const start = i;
    for (; i < text.length; i++) { if (text[i] === '(') depth++; else if (text[i] === ')' && --depth === 0) break; }
    out.push({ url: m[2], text: text.slice(start, i + 1) });
  }
  return out;
}
it('every fetch to /api/contacts, /api/crm, /api/tasks sends authHeaders() or is allowlisted', () => {
  const seen = new Set<string>(); let total = 0;
  for (const f of files('src')) {
    for (const c of calls(readFileSync(join(root, f), 'utf8'))) {
      total++;
      const key = `${f}::${c.url}`;
      if (ALLOW[key]) { seen.add(key); continue; }
      expect(c.text, `${f} fetches ${c.url} without authHeaders()`).toContain('authHeaders()');
    }
  }
  expect(total).toBeGreaterThanOrEqual(25);
  for (const k of Object.keys(ALLOW)) expect(seen.has(k), `stale allowlist entry ${k}`).toBe(true);
});
it('the scanner itself detects a missing header (self-test)', () => {
  expect(calls("await fetch('/api/tasks', { method: 'POST' })")[0].text).not.toContain('authHeaders()');
  expect(calls("await fetch('/api/crm', { headers: authHeaders() })")[0].text).toContain('authHeaders()');
});
