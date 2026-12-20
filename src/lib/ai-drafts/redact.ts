// Data minimisation: strip personal data BEFORE any text can reach a model.
const MAX_LEN = 4000;

export interface RedactOptions { knownNames?: string[] }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Non-ASCII decimal digit blocks (NFKC already folds fullwidth forms).
const DIGIT_ZEROS = [0x660, 0x6f0, 0x7c0, 0x966, 0x9e6, 0xa66, 0xae6, 0xb66, 0xbe6, 0xc66, 0xce6, 0xd66, 0xe50, 0xed0, 0xf20, 0x1040, 0x17e0, 0x1810];
export function normalizeText(input: string): string {
  // Strip format characters (zero-width, BOM, soft hyphen, bidi marks) that split tokens.
  const t = String(input ?? '').normalize('NFKC').replace(/\p{Cf}/gu, '');
  return t.replace(/\p{Nd}/gu, (c) => {
    const cp = c.codePointAt(0)!;
    const z = DIGIT_ZEROS.find((b) => cp >= b && cp < b + 10);
    return z === undefined ? c : String(cp - z);
  });
}
const DIGIT_WORDS = '(?:zero|oh|one|two|three|four|five|six|seven|eight|nine|niner)';
const SPELLED_DIGITS = new RegExp(`\\b${DIGIT_WORDS}(?:[\\s,.-]+${DIGIT_WORDS}){6,}\\b`, 'gi');
const SPELLED_EMAIL = /\b[\w.+-]+\s*[\[(]?\s*at\s*[\])]?\s*[\w-]+(?:\s*[\[(]?\s*dot\s*[\])]?\s*[\w-]+)+/gi;
const TOWNS = '(?:kingston|st\\.?\\s*andrew|st\\.?\\s*catherine|clarendon|manchester|st\\.?\\s*elizabeth|westmoreland|hanover|st\\.?\\s*james|trelawny|st\\.?\\s*ann|st\\.?\\s*mary|portland|st\\.?\\s*thomas|montego bay|mandeville|spanish town|portmore|ocho rios|may pen|negril|savanna[- ]la[- ]mar|half[- ]way[- ]tree|old harbour|linstead|santa cruz|lucea|falmouth|port antonio|morant bay|black river|bog walk)';
const NOT_NAMES = new Set('looking interested trying writing wondering calling a an the not in from at just so very here with after new ordering asking sorry sure hoping planning also still now going about interested wanting needing'.split(' '));
const GREETING_SKIP = new Set('there team all guys sir madam again everyone folks'.split(' '));

export function redact(input: string, opts: RedactOptions = {}): string {
  let t = normalizeText(input).slice(0, MAX_LEN);
  // Links, with or without scheme
  t = t.replace(/\bhttps?:\/\/\S+/gi, '[LINK]');
  // Emails, including spelled "name at host dot com"
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '[EMAIL]');
  t = t.replace(SPELLED_EMAIL, '[EMAIL]');
  t = t.replace(/\bwww\.\S+/gi, '[LINK]');
  t = t.replace(/\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|co|io|jm|me|ly|biz|info)\b\S*/gi, '[LINK]');
  // Spelled-out digit sequences (7+ digit words)
  t = t.replace(SPELLED_DIGITS, '[PHONE]');
  // IBAN
  t = t.replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, '[CARD]');
  // Payment cards: 13-19 digits with optional spaces/dashes
  t = t.replace(/\b(?:\d[ -]?){13,19}\b/g, '[CARD]');
  t = t.replace(/\b(cvv|cvc|account|acct|routing|sort code)\s*(?:no\.?|number|#)?\s*[:=]?\s*\d[\d -]{2,}/gi, '$1 [CARD]');
  // Phones: 7+ digits with separators
  t = t.replace(/(?:\+|\b00)?\(?\d{1,4}\)?(?:[\s.-]?\(?\d{1,4}\)?){2,5}\d?/g, (m) => (m.replace(/\D/g, '').length >= 7 ? '[PHONE]' : m));
  // Street addresses with a suffix
  t = t.replace(/\b(?:lot\s+)?\d{1,6}[A-Za-z]?\s+(?:[A-Za-z0-9'.-]+\s+){0,4}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|crescent|close|terrace|place|pl|gardens?|heights|circle)\b\.?(?:,?\s+[A-Za-z .'-]{2,30})?/gi, '[ADDRESS]');
  // Addresses without a suffix: Lot/Unit/Apt/Suite/Flat/House/#, parishes and towns
  t = t.replace(/(?:\b(?:lot|unit|apt|apartment|suite|flat|bldg|building|house|block)\b\s*#?\s*\d+[A-Za-z]?|#\s*\d+[A-Za-z]?)\b[^.\n;]{0,40}/gi, '[ADDRESS]');
  t = t.replace(new RegExp(`\\b${TOWNS}\\b`, 'gi'), '[ADDRESS]');
  t = t.replace(/\bp\.?o\.?\s*box\s*\d+\b/gi, '[ADDRESS]');
  t = t.replace(/\b(?:postal|zip)\s*(?:code)?\s*[:#]?\s*[A-Za-z0-9 -]{3,9}\b/gi, '[ADDRESS]');
  // Names: introductions (case-insensitive) and greetings
  t = t.replace(/\b(my name is|mi name is|mi name|my name|call me|i am|i'm|im|this is|name:)\s+([\p{L}'-]+)(?:\s+[\p{L}'-]+)?/giu, (m, k, w) => (/^(i am|i'm|im|this is)$/i.test(k) && NOT_NAMES.has(String(w).toLowerCase()) ? m : `${k} [NAME]`));
  t = t.replace(/\b(hi|hello|hey|dear|thanks|thank you|regards|cheers),?\s+([\p{L}'-]+)(?:\s+[\p{L}'-]+)?/giu, (m, k, w) => (GREETING_SKIP.has(String(w).toLowerCase()) || !/^\p{Lu}/u.test(String(w)) ? m : `${k} [NAME]`));
  // Social handles
  t = t.replace(/(^|[\s(])@[\w.]{2,}/g, '$1[HANDLE]');
  // Known names (contact / staff) wherever they appear
  for (const n of opts.knownNames ?? []) {
    for (const part of normalizeText(String(n)).split(/\s+/).filter((p) => p.length >= 2)) {
      t = t.replace(new RegExp(`\\b${esc(part)}\\b`, 'gi'), '[NAME]');
    }
  }
  return t;
}

// Final tripwire, run on already-redacted text: true if ANY personal-data shape
// survived. Callers must fail closed (hand to a human) when it returns true.
export function containsResidualPii(text: string): boolean {
  const t = normalizeText(text);
  return /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(t)
    || new RegExp(SPELLED_EMAIL.source, 'i').test(t)
    || /(?:\d[\s().-]*){7,}/.test(t)
    || /\p{Nd}/u.test(t.replace(/[0-9]/g, ''))
    || new RegExp(SPELLED_DIGITS.source, 'i').test(t)
    || /\bhttps?:\/\/|\bwww\./i.test(t)
    || /\b[a-z0-9-]+\.(?:com|net|org|co|io|jm|me|ly|biz|info)\b/i.test(t)
    || /\b(?:lot|unit|apt|apartment|suite|flat|house)\s*#?\s*\d/i.test(t)
    || /\b(my name is|mi name is|mi name|call me)\s+(?!\[NAME\])\p{L}/iu.test(t)
    || /(^|[\s(])@\w/.test(t)
    || new RegExp(`\\b${TOWNS}\\b`, 'i').test(t);
}
