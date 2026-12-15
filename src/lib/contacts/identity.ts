/**
 * contacts/identity — the single contact identity resolver shared by the
 * WhatsApp, email, WooCommerce, GSM and /api/contacts paths (WP-F4).
 *
 * Policy inherited from CONTACT-001A (do not weaken without owner decision):
 *  - NEVER merge contacts automatically and never add a global unique
 *    phone/email constraint: a number or mailbox may be shared on purpose.
 *  - When more than one contact could be the person, return `ambiguous` and
 *    let the caller leave the record unlinked for human review. Never pick
 *    "the first one" and never create yet another duplicate.
 *  - A failed lookup is an `error`, never "no match" (the old code treated a
 *    failed query as empty and created a duplicate).
 *
 * SECURITY: user-controlled email/phone values are never concatenated into a
 * PostgREST `.or()` filter string. Each identifier is its own parameterised
 * `.ilike/.eq` query and every returned row is verified for an EXACT match in
 * code (this also neutralises `*`, which PostgREST turns into `%` and which
 * cannot be escaped). Same class as the WooCommerce finding fixed earlier.
 *
 * Takes the Supabase client as a parameter so it is testable with a fake and
 * never touches the browser client.
 */

export const CONTACT_COLUMNS = 'id, name, email, phone, phone_normalized, company, sources';

/** Candidates fetched per identifier. More than one distinct hit is ambiguous anyway. */
const CANDIDATE_LIMIT = 10;
/** E.164 allows 15 digits; shorter than 7 is a shortcode / not a dialable number. */
const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 15;

/** Last 10 digits — matches the stored `contacts.phone_normalized` convention. */
export function normalizePhone(raw: string): string {
  const digits = (raw || '').replace(/[^\d]/g, '');
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function normalizeEmail(raw: string): string {
  return (raw || '').toLowerCase().trim();
}

/**
 * Country-aware phone identity (WP-F4 policy, replaces last-10-digit matching).
 *
 *  - `full` is the E.164 digit string when the country is PROVABLE from the text:
 *      * explicit international form (`+`, `00`, or a WhatsApp JID): the digits as given;
 *      * Jamaica/NANP-876/658 (Jamaica is the home market): 7-digit local => 1876+d,
 *        10-digit 876/658 => 1+d, 11-digit 1876/1658 => d.
 *    No other country is inferred. A bare 10-digit number outside 876/658 (could be
 *    NANP, India, ...), or an 11-digit 1xxx number outside 876/658 (could be a Chinese
 *    mobile), has `full === null` (country unknown).
 *  - `last10` stays the `contacts.phone_normalized` storage key (existing readers).
 *  - `keys` are the phone_normalized values to query: last10, plus the 7-digit local
 *    form for Jamaican numbers (legacy rows stored it that way).
 */
export interface PhoneId {
  digits: string;
  full: string | null;
  last10: string;
  keys: string[];
}
const JAMAICA_AREA = /^(876|658)/;

export function parsePhone(raw: string): PhoneId | null {
  const text = String(raw || '').trim();
  let digits = text.replace(/[^\d]/g, '');
  const explicit = /^\+/.test(text) || /^00/.test(digits) && /^\s*(\+|00)/.test(text);
  if (/^\s*00/.test(text)) digits = digits.replace(/^00/, '');
  if (digits.length < MIN_PHONE_DIGITS || digits.length > MAX_PHONE_DIGITS) return null;
  let full: string | null = null;
  if (explicit) full = digits;
  else if (digits.length === 7) full = `1876${digits}`;
  else if (digits.length === 10 && JAMAICA_AREA.test(digits)) full = `1${digits}`;
  else if (digits.length === 11 && digits[0] === '1' && JAMAICA_AREA.test(digits.slice(1))) full = digits;
  const base = full ?? digits;
  const last10 = base.length > 10 ? base.slice(-10) : base;
  const keys = [last10];
  if (full && full.startsWith('1') && JAMAICA_AREA.test(last10)) keys.push(last10.slice(3));
  if (digits.length === 7 && !keys.includes(digits)) keys.push(digits);
  return { digits, full, last10, keys: [...new Set(keys)] };
}

/** The phone_normalized key for a usable phone, or '' (too short, or longer than E.164 such as a LID). */
export function phoneIdentity(raw: string): string {
  return parsePhone(raw)?.last10 || '';
}

export type PhoneVerdict = 'same' | 'country_mismatch' | 'country_unverified';

/**
 * Compare an incoming phone with a candidate row that shares its phone_normalized key.
 *  - both countries known: equal => same, different => country_mismatch (shared last 10 only);
 *  - candidate country unprovable (legacy last-10-only row, or raw `phone` missing /
 *    contradicting phone_normalized) or incoming country unknown => country_unverified,
 *    EXCEPT both unknown with identical raw digits (same entry convention) => same.
 */
export function comparePhones(incoming: PhoneId, row: { phone?: unknown }): PhoneVerdict {
  const cand = typeof row?.phone === 'string' ? parsePhone(row.phone) : null;
  if (!cand || cand.last10 !== incoming.last10) return 'country_unverified';
  if (incoming.full && cand.full) return incoming.full === cand.full ? 'same' : 'country_mismatch';
  if (!incoming.full && !cand.full && incoming.digits === cand.digits) return 'same';
  return 'country_unverified';
}

/**
 * Phone from a WhatsApp JID/chat id, in explicit international form (`+<digits>`; JIDs always
 * carry the country code), or '' when the id is not a personal phone-number JID. `@lid` ids are
 * opaque and NOT phone numbers (CONTACT-001A: no inference that PN and LID are equal); groups,
 * broadcasts and newsletters are not people.
 */
export function phoneFromChatId(chatId: string): string {
  const match = /^([^@]+)@(s\.whatsapp\.net|c\.us)$/i.exec(String(chatId || '').trim());
  if (!match || !/^\d+$/.test(match[1])) return '';
  return parsePhone(`+${match[1]}`) ? `+${match[1]}` : '';
}

/** Escape LIKE metacharacters so a value is matched literally by ilike. */
export const escapeLike = (s: string): string => s.replace(/[\\%_]/g, c => `\\${c}`);

/**
 * Escape for a user-typed SEARCH term used inside a `%...%` ilike. `*` cannot be
 * escaped in PostgREST, so it is left to widen only the caller's own search.
 */
export const searchPattern = (s: string): string => `%${escapeLike(s)}%`;

export interface ContactCandidate {
  id: string;
  row: any;
  matchedOn: Array<'email' | 'phone'>;
  /** Shares the phone key but the country is different or unprovable: human review, never a match. */
  phoneReview?: Exclude<PhoneVerdict, 'same'>;
}

export type CandidateLookup =
  | { ok: true; candidates: ContactCandidate[] }
  | { ok: false };

/**
 * All contacts whose email (case-insensitive, exact) or normalised phone
 * (exact) equals the given identifiers, de-duplicated by id.
 */
export async function findContactCandidates(
  sb: any,
  ids: { email?: string; phone?: string },
): Promise<CandidateLookup> {
  const emailLower = normalizeEmail(ids.email || '');
  const phone = parsePhone(ids.phone || '');
  const found = new Map<string, ContactCandidate>();
  const add = (row: any, via: 'email' | 'phone') => {
    if (!row?.id) return;
    const entry = found.get(row.id) || { id: row.id, row, matchedOn: [] };
    if (!entry.matchedOn.includes(via)) entry.matchedOn.push(via);
    found.set(row.id, entry);
  };

  if (emailLower) {
    // A literal `*` is a wildcard PostgREST cannot escape, so use exact equality
    // for such (rare) addresses instead of pattern matching.
    const base = sb.from('contacts').select(CONTACT_COLUMNS);
    const query = emailLower.includes('*') ? base.eq('email', emailLower) : base.ilike('email', escapeLike(emailLower));
    const { data, error } = await query.limit(CANDIDATE_LIMIT);
    if (error) return { ok: false };
    for (const row of data || []) if (normalizeEmail(String(row?.email || '')) === emailLower) add(row, 'email');
  }
  if (phone) {
    const { data, error } = await sb.from('contacts').select(CONTACT_COLUMNS).in('phone_normalized', phone.keys).limit(CANDIDATE_LIMIT);
    if (error) return { ok: false };
    for (const row of data || []) {
      if (!phone.keys.includes(String(row?.phone_normalized))) continue;
      const verdict = comparePhones(phone, row);
      if (verdict === 'same') add(row, 'phone');
      else {
        add(row, 'phone');
        found.get(row.id)!.phoneReview = verdict;
      }
    }
  }
  // A row linked ONLY by a last-10 collision with a PROVEN different country is a coincidence, not a
  // candidate, once another contact matches the full international number exactly.
  const all = [...found.values()];
  const exactPhone = all.some(c => c.matchedOn.includes('phone') && !c.phoneReview);
  const candidates = all.filter(c => !(exactPhone && c.phoneReview === 'country_mismatch' && c.matchedOn.length === 1));
  return { ok: true, candidates };
}

export type ResolveOutcome =
  | { status: 'matched'; id: string }
  | { status: 'created'; id: string }
  /** Two or more contacts (or conflicting email/phone owners) — needs a human. */
  | { status: 'ambiguous'; candidates: Array<{ id: string; matchedOn: Array<'email' | 'phone'>; phoneReview?: 'country_mismatch' | 'country_unverified' }> }
  /** Neither a usable email nor a usable phone was supplied. */
  | { status: 'no_identifier' }
  | { status: 'error' };

export interface ResolveInput {
  name: string;
  email?: string;
  phone?: string;
  company?: string;
  notes?: string;
  source: string;
}

/**
 * Per-process serialisation of resolves that share an identifier, so a burst of
 * concurrent webhooks for the same new person creates ONE contact instead of
 * several (check-then-insert race). LIMIT: this is warm-process only; separate
 * serverless instances can still race, and a global unique constraint is rejected
 * by policy. Any resulting duplicates surface later as `ambiguous`, never merged.
 */
const identityTails = new Map<string, Promise<unknown>>();
async function withIdentityLock<T>(keys: string[], fn: () => Promise<T>): Promise<T> {
  let waited: Array<Promise<unknown> | undefined>;
  do {
    waited = keys.map(k => identityTails.get(k));
    await Promise.all(waited.map(p => p?.catch(() => undefined)));
  } while (keys.some((k, i) => identityTails.get(k) !== waited[i]));
  const run = fn();
  const tail = run.catch(() => undefined);
  keys.forEach(k => identityTails.set(k, tail));
  try {
    return await run;
  } finally {
    keys.forEach(k => { if (identityTails.get(k) === tail) identityTails.delete(k); });
  }
}

/**
 * Find the single existing contact for an email and/or phone (filling empty
 * fields on it), or create one. Ambiguity and lookup failure never create or
 * modify anything.
 */
export async function resolveContactIdentity(sb: any, opts: ResolveInput): Promise<ResolveOutcome> {
  const emailLower = normalizeEmail(opts.email || '');
  const phoneNorm = phoneIdentity(opts.phone || '');
  if (!emailLower && !phoneNorm) return { status: 'no_identifier' };
  const keys = [emailLower && `e:${emailLower}`, phoneNorm && `p:${phoneNorm}`].filter(Boolean) as string[];
  return withIdentityLock(keys, () => resolveLocked(sb, opts, emailLower, phoneNorm));
}

async function resolveLocked(sb: any, opts: ResolveInput, emailLower: string, phoneNorm: string): Promise<ResolveOutcome> {

  let lookup: CandidateLookup;
  try {
    lookup = await findContactCandidates(sb, { email: emailLower, phone: opts.phone });
  } catch {
    return { status: 'error' };
  }
  if (!lookup.ok) return { status: 'error' };

  // More than one candidate, or any candidate that only shares the phone key with a different or
  // unprovable country, is a human decision: nothing is linked, filled, created or merged.
  if (lookup.candidates.length > 1 || lookup.candidates.some(c => c.phoneReview)) {
    return {
      status: 'ambiguous',
      candidates: lookup.candidates.map(c => ({ id: c.id, matchedOn: c.matchedOn, ...(c.phoneReview ? { phoneReview: c.phoneReview } : {}) })),
    };
  }

  if (lookup.candidates.length === 1) {
    const existing = lookup.candidates[0].row;
    const updates: Record<string, any> = {};
    if (emailLower && !existing.email) updates.email = emailLower;
    if (phoneNorm && !existing.phone_normalized) {
      updates.phone_normalized = phoneNorm;
      if (opts.phone) updates.phone = opts.phone;
    }
    if (opts.company && !existing.company) updates.company = opts.company;
    const existingSources: string[] = existing.sources || [];
    if (opts.source && !existingSources.includes(opts.source)) updates.sources = [...existingSources, opts.source];
    if (Object.keys(updates).length > 0) await sb.from('contacts').update(updates).eq('id', existing.id);
    return { status: 'matched', id: existing.id };
  }

  const { data, error } = await sb
    .from('contacts')
    .insert({
      name: opts.name || 'Unknown',
      email: emailLower || null,
      phone: opts.phone || null,
      phone_normalized: phoneNorm || null,
      company: opts.company || null,
      notes: opts.notes || null,
      source: opts.source,
      sources: [opts.source],
      status: 'NEW',
    })
    .select('id')
    .single();
  if (error || !data) {
    console.error('[contacts] identity insert error:', error?.message);
    return { status: 'error' };
  }
  return { status: 'created', id: data.id };
}

/**
 * Convenience for ingestion paths that only need "a contact id or none":
 * ambiguity and failure leave the record unlinked. Ambiguity is logged by
 * count only (no identifiers) so it can be found in logs for human review.
 */
export async function resolveContactId(sb: any, opts: ResolveInput, channel: string): Promise<string | null> {
  const out = await resolveContactIdentity(sb, opts);
  if (out.status === 'matched' || out.status === 'created') return out.id;
  if (out.status === 'ambiguous') {
    console.warn(`[contacts] ${channel}: ambiguous identity (${out.candidates.length} candidates); left unlinked for review`);
  }
  return null;
}

/** Link-only lookup (no create): the unique contact for a phone, else null. */
export async function findContactByPhone(
  sb: any,
  phone: string,
  channel: string,
): Promise<{ id: string; name: string | null } | null> {
  let lookup: CandidateLookup;
  try {
    lookup = await findContactCandidates(sb, { phone });
  } catch {
    return null;
  }
  if (!lookup.ok || lookup.candidates.length === 0) return null;
  if (lookup.candidates.length > 1 || lookup.candidates.some(c => c.phoneReview)) {
    console.warn(`[contacts] ${channel}: ambiguous phone (${lookup.candidates.length} candidates); left unlinked for review`);
    return null;
  }
  const row = lookup.candidates[0].row;
  return { id: row.id, name: row.name || null };
}
