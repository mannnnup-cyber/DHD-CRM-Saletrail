// Data minimisation: strip personal data BEFORE any text can reach a model.
const MAX_LEN = 4000;

export interface RedactOptions { knownNames?: string[] }

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function redact(input: string, opts: RedactOptions = {}): string {
  let t = String(input ?? '').slice(0, MAX_LEN);
  // URLs (may carry tokens / personal ids)
  t = t.replace(/\bhttps?:\/\/\S+/gi, '[LINK]');
  // Emails
  t = t.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, '[EMAIL]');
  // IBAN
  t = t.replace(/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/g, '[CARD]');
  // Payment cards: 13-19 digits with optional spaces/dashes
  t = t.replace(/\b(?:\d[ -]?){13,19}\b/g, '[CARD]');
  // Payment keywords with trailing digits (CVV, account/routing numbers)
  t = t.replace(/\b(cvv|cvc|account|acct|routing|sort code)\s*(?:no\.?|number|#)?\s*[:=]?\s*\d[\d -]{2,}/gi, '$1 [CARD]');
  // Phones: international or local, 7+ digits with separators
  t = t.replace(/(?:\+|\b00)?\(?\d{1,4}\)?(?:[\s.-]?\(?\d{1,4}\)?){2,5}\d?/g, (m) => (m.replace(/\D/g, '').length >= 7 ? '[PHONE]' : m));
  // Street addresses
  t = t.replace(/\b(?:lot\s+)?\d{1,6}[A-Za-z]?\s+(?:[A-Za-z0-9'.-]+\s+){0,4}(?:street|st|road|rd|avenue|ave|lane|ln|drive|dr|boulevard|blvd|way|court|ct|crescent|close|terrace|place|pl|gardens?|heights|circle)\b\.?(?:,?\s+[A-Za-z .'-]{2,30})?/gi, '[ADDRESS]');
  t = t.replace(/\bp\.?o\.?\s*box\s*\d+\b/gi, '[ADDRESS]');
  t = t.replace(/\b(?:postal|zip)\s*(?:code)?\s*[:#]?\s*[A-Za-z0-9 -]{3,9}\b/gi, '[ADDRESS]');
  // Names: introductions and greetings
  t = t.replace(/\b([Mm]y name is|[Ii] am|[Ii]'m|[Tt]his is|[Nn]ame:)\s+[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?/gu, '$1 [NAME]');
  t = t.replace(/\b([Hh]i|[Hh]ello|[Hh]ey|[Dd]ear|[Tt]hanks|[Tt]hank you|[Rr]egards|[Cc]heers),?\s+[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+)?/gu, '$1 [NAME]');
  // Known names (contact / staff) wherever they appear
  for (const n of opts.knownNames ?? []) {
    for (const part of String(n).split(/\s+/).filter((p) => p.length >= 2)) {
      t = t.replace(new RegExp(`\\b${esc(part)}\\b`, 'gi'), '[NAME]');
    }
  }
  return t;
}

// Final tripwire: true if obvious personal data survived redaction.
export function containsResidualPii(text: string): boolean {
  return /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(text)
    || /(?:\d[ -]?){9,}/.test(text)
    || /\bhttps?:\/\//i.test(text);
}
