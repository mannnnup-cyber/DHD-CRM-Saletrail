// Grounding: drafts may only use a staff-curated snippet list passed in.
export interface Snippet { id: string; title: string; body: string }

const STOP = new Set('the a an and or of to for in on at is are was were be do does did can could would you your we our i me my it this that with what how when where who which please hi hello thanks thank have has any there about from'.split(' '));
export const tokens = (s: string) => [...new Set(s.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])].filter((w) => !STOP.has(w));

export const MAX_SNIPPETS = 3;
export const MIN_OVERLAP = 2;

export function selectGrounding(question: string, snippets: Snippet[]): Snippet[] {
  const q = tokens(question);
  if (!q.length) return [];
  return snippets
    .map((s) => { const st = new Set(tokens(`${s.title} ${s.body}`)); return { s, score: q.filter((w) => st.has(w)).length }; })
    .filter((x) => x.score >= MIN_OVERLAP)
    .sort((a, b) => b.score - a.score || a.s.id.localeCompare(b.s.id))
    .slice(0, MAX_SNIPPETS)
    .map((x) => x.s);
}
