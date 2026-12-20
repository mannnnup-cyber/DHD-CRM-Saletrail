import { createHash } from 'node:crypto';

// Draft lifecycle. Nothing here sends. A draft is only "sendable" after an
// explicit approval by a logged-in human of the EXACT text about to be sent.
export interface DraftRecord {
  id: string;
  conversation_ref: string;
  status: 'pending' | 'approved' | 'rejected';
  author: 'ai';
  text: string;
  sources: string[];
  revision: number;
  edited_by: string | null;
  created_by: string;
  rejected_by: string | null;
  approved_by: string | null;
  approved_text: string | null;
  approved_text_sha256: string | null;
  approved_at: string | null;
}
export const sha256 = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const human = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.toLowerCase() !== 'ai' && !/^ai[:_-]/i.test(id);

export function newDraft(id: string, conversationRef: string, text: string, sources: string[], createdBy = 'system'): DraftRecord {
  return { id, conversation_ref: conversationRef, status: 'pending', author: 'ai', text, sources, revision: 1, created_by: createdBy, rejected_by: null, edited_by: null, approved_by: null, approved_text: null, approved_text_sha256: null, approved_at: null };
}

// Editing creates a new pending revision; any previous approval is void.
export function editDraft(d: DraftRecord, editorId: string, text: string): DraftRecord {
  if (!human(editorId)) throw new Error('A logged-in staff user is required.');
  if (d.status === 'rejected') throw new Error('Draft was rejected.');
  const t = String(text ?? '').trim();
  if (!t || t.length > 1500) throw new Error('Invalid draft text.');
  return { ...d, text: t, status: 'pending', revision: d.revision + 1, edited_by: editorId, approved_by: null, approved_text: null, approved_text_sha256: null, approved_at: null };
}

// The approver must submit the exact text they reviewed; a mismatch (e.g. it was
// edited meanwhile) is refused and the draft stays pending.
export function approveDraft(d: DraftRecord, approverId: string, reviewedText: string, now = new Date()): DraftRecord {
  if (!human(approverId)) throw new Error('A logged-in staff user is required.');
  if (d.status !== 'pending') throw new Error('Only pending drafts can be approved.');
  if (reviewedText !== d.text) throw new Error('Text changed since review; re-approve the exact text.');
  return { ...d, status: 'approved', revision: d.revision + 1, approved_by: approverId, approved_text: d.text, approved_text_sha256: sha256(d.text), approved_at: now.toISOString() };
}

export function rejectDraft(d: DraftRecord, userId: string): DraftRecord {
  if (!human(userId)) throw new Error('A logged-in staff user is required.');
  if (d.status !== 'pending') throw new Error('Only pending drafts can be rejected.');
  return { ...d, status: 'rejected', revision: d.revision + 1, rejected_by: userId };
}

// Guard for any staff send path: exact approved text only.
export function isSendable(d: DraftRecord, textToSend: string): boolean {
  return d.status === 'approved' && !!d.approved_by && d.approved_text === textToSend && d.approved_text_sha256 === sha256(textToSend);
}
