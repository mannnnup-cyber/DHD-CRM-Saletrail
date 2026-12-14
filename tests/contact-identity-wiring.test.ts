import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');
function sources(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap(name => {
    const rel = `${dir}/${name}`;
    if (statSync(join(root, rel)).isDirectory()) return sources(rel);
    return /\.tsx?$/.test(name) && !/\.test\./.test(name) ? [rel] : [];
  });
}

describe('contact identity wiring (WP-F4)', () => {
  // Guards: a channel re-implementing its own divergent resolver/normaliser.
  it.each(['api/whatsapp.ts', 'api/email.ts', 'api/contacts.ts', 'src/lib/woocommerce/persist.ts'])(
    '%s uses the shared identity helper and has no private normalizePhone or interpolated email filter',
    file => {
      const src = read(file);
      expect(src).toMatch(/contacts\/identity\.js/);
      expect(src).not.toMatch(/function\s+normalizePhone\s*\(/);
      expect(src).not.toMatch(/email\.ilike\.\$\{/);
      expect(src).not.toMatch(/phone_normalized\.eq\.\$\{/);
    },
  );

  // Guards: new interpolated `.or(...)` of unquoted user input. Allowlist = reviewed sites:
  //  - whatsapp.ts search: values pass through JSON.stringify(literalSearchPattern(q)) (quoted+escaped)
  //  - email-server.ts cursor: uuid + strict timestamp regex validated before use
  it('no unreviewed .or() template interpolation in api/ or src/lib', () => {
    const allowed: Record<string, number> = { 'api/whatsapp.ts': 2, 'src/lib/inbox/email-server.ts': 1 };
    const offenders: string[] = [];
    for (const file of [...sources('api'), ...sources('src/lib')]) {
      const hits = (read(file).match(/\.or\(\s*`[^`]*\$\{/g) || []).length;
      if (hits !== (allowed[file] || 0)) offenders.push(`${file}: ${hits}`);
    }
    expect(offenders).toEqual([]);
  });

  // Guards: GSM lookups going back to full-digit equality that never matches last-10 storage.
  it('the GSM and WhatsApp-call paths look contacts up through findContactByPhone', () => {
    const src = read('api/whatsapp.ts');
    expect(src.match(/findContactByPhone\(/g)?.length).toBe(2);
    expect(src).not.toMatch(/phone_normalized\.ilike\.%\$\{callerAsPhone/);
  });

  // Guards: a re-run of lead conversion re-pointing an already-linked email (and so its rep-scoped
  // inbox visibility) to a different contact.
  it('email contact linking is fill-only (never overwrites an existing contact_id)', () => {
    expect(read('api/email.ts')).toMatch(/update\(\{ contact_id: contactId \}\)\.eq\('id', emailId\)\.is\('contact_id', null\)/);
  });
  // Guards: the WhatsApp message/call/GSM writers overwriting an existing association.
  it('WhatsApp messages are idempotent on provider id and GSM calls never overwrite an existing row', () => {
    const src = read('api/whatsapp.ts');
    expect(src).toMatch(/\.eq\('provider_message_id', messageId\)/);
    expect(src).toMatch(/onConflict: 'phone_normalized,called_at', ignoreDuplicates: true/);
  });
});
