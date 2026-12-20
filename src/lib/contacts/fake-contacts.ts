/** Test-only PostgREST-like fake for the contacts table (no production importer). */
/**
 * Fake `contacts` table that behaves like PostgREST for ilike/eq and THROWS on
 * `.or()`: any code path that builds a filter string fails the test loudly.
 */
export function fakeContacts(seed: any[] = [], opts: { failSelect?: boolean; failInsert?: boolean; latencyMs?: number } = {}) {
  const contacts = [...seed];
  const log = { filters: [] as string[], updates: [] as any[], inserts: [] as any[] };
  const client: any = {
    from(table: string) {
      if (table !== 'contacts') throw new Error(`unexpected table ${table}`);
      return {
        select() {
          const preds: ((c: any) => boolean)[] = [];
          let max = Infinity;
          const q: any = {
            or() { throw new Error('.or() filter string must not be used'); },
            filter() { throw new Error('.filter() must not be used'); },
            ilike(col: string, pattern: string) {
              log.filters.push(`ilike:${col}:${pattern}`);
              let re = '';
              for (let i = 0; i < pattern.length; i++) {
                const ch = pattern[i];
                if (ch === '\\' && i + 1 < pattern.length) re += pattern[++i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                else if (ch === '%' || ch === '*') re += '.*';
                else if (ch === '_') re += '.';
                else re += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              }
              const rx = new RegExp(`^${re}$`, 'i');
              preds.push(c => rx.test(String(c[col] ?? '')));
              return q;
            },
            eq(col: string, v: any) { log.filters.push(`eq:${col}:${v}`); preds.push(c => c[col] === v); return q; },
            in(col: string, vals: any[]) { log.filters.push(`in:${col}:${vals.join('|')}`); preds.push(c => vals.includes(c[col])); return q; },
            limit(n: number) { max = n; return q; },
            then(resolve: any) {
              // Snapshot at query time, deliver after the latency: models a real DB round trip so
              // check-then-insert races are observable.
              const result = opts.failSelect
                ? { data: null, error: { message: 'boom' } }
                : { data: contacts.filter(c => preds.every(p => p(c))).slice(0, max), error: null };
              if (opts.latencyMs) setTimeout(() => resolve(result), opts.latencyMs);
              else resolve(result);
            },
          };
          return q;
        },
        insert(row: any) {
          log.inserts.push(row);
          const created = { id: `c${contacts.length + 1}`, ...row };
          if (!opts.failInsert) contacts.push(created);
          return { select: () => ({ single: () => Promise.resolve(opts.failInsert ? { data: null, error: { message: 'x' } } : { data: { id: created.id }, error: null }) }) };
        },
        update(patch: any) {
          return { eq: (_k: string, id: string) => { log.updates.push({ id, patch }); Object.assign(contacts.find(x => x.id === id) || {}, patch); return Promise.resolve({ error: null }); } };
        },
      };
    },
  };
  return { client, contacts, log };
}

