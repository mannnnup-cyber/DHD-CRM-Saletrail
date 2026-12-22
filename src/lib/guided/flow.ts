// Guided conversation flows: a pure, deterministic state machine.
// It NEVER sends anything. It only computes the next step and a suggested
// prompt / numbered quick replies that a logged-in staff member may choose to
// send through the normal, separately authorised send path.

export interface FlowStep {
  id: string;
  prompt: string;                       // suggested text for staff to send
  field?: string;                       // field captured from the customer reply
  options?: string[];                   // numbered menu; reply "1".."n" selects
  validate?: (value: string) => boolean;
  next: string | null;                  // next step id; null = flow complete
  handoff?: boolean;                    // true = hand to a named human
}
export interface FlowDefinition { id: string; start: string; steps: Record<string, FlowStep>; }
export interface FlowRun {
  flowId: string;
  stepId: string;
  data: Record<string, string>;
  seen: string[];                       // inbound message ids already applied (idempotency)
  done: boolean;
  handoff: boolean;
}
export interface Suggestion {
  text: string;                         // suggestion only, never auto-sent
  quickReplies: string[];
  handoff: boolean;
  done: boolean;
  autoSend: false;                      // structural guarantee consumers can assert on
}

const nonEmpty = (v: string) => v.trim().length > 0 && v.length <= 500;
const positiveInt = (v: string) => /^\d{1,6}$/.test(v.trim()) && Number(v) > 0;

// Pilot: quote intake. No price, stock or lead-time promises anywhere.
export const quoteIntakeFlow: FlowDefinition = {
  id: 'quote-intake',
  start: 'product',
  steps: {
    product: { id: 'product', prompt: 'Which product would you like a quote for?', field: 'product', validate: nonEmpty, next: 'quantity' },
    quantity: { id: 'quantity', prompt: 'How many do you need?', field: 'quantity', validate: positiveInt, next: 'due' },
    due: { id: 'due', prompt: 'When do you need it by?', field: 'due_date', validate: nonEmpty, next: 'artwork' },
    artwork: { id: 'artwork', prompt: 'Do you have artwork ready?', field: 'artwork', options: ['Yes, I have artwork', 'No, I need design help'], next: 'handoff' },
    handoff: { id: 'handoff', prompt: 'Thank you. A team member will follow up with your quote.', next: null, handoff: true },
  },
};

export function startRun(flow: FlowDefinition): FlowRun {
  return { flowId: flow.id, stepId: flow.start, data: {}, seen: [], done: false, handoff: false };
}

export function suggest(flow: FlowDefinition, run: FlowRun): Suggestion {
  const step = flow.steps[run.stepId];
  if (!step) return { text: '', quickReplies: [], handoff: true, done: true, autoSend: false };
  return { text: step.prompt, quickReplies: step.options ? step.options.map((o, i) => `${i + 1}. ${o}`) : [], handoff: !!step.handoff, done: run.done, autoSend: false };
}

// Apply one inbound customer reply. Pure: returns a new run, never mutates.
export function advance(flow: FlowDefinition, run: FlowRun, inbound: { id: string; text: string }): { run: FlowRun; suggestion: Suggestion; accepted: boolean } {
  if (run.seen.includes(inbound.id) || run.done) return { run, suggestion: suggest(flow, run), accepted: false };
  const step = flow.steps[run.stepId];
  if (!step || !step.field) return { run, suggestion: suggest(flow, run), accepted: false };
  let value = inbound.text.trim();
  if (step.options) {
    const n = /^\d{1,2}$/.test(value) ? Number(value) : 0;
    if (n < 1 || n > step.options.length) return { run: { ...run, seen: [...run.seen, inbound.id] }, suggestion: suggest(flow, run), accepted: false };
    value = step.options[n - 1];
  }
  if (step.validate && !step.validate(value)) return { run: { ...run, seen: [...run.seen, inbound.id] }, suggestion: suggest(flow, run), accepted: false };
  const nextId = step.next;
  const nextStep = nextId ? flow.steps[nextId] : undefined;
  const next: FlowRun = {
    ...run,
    data: { ...run.data, [step.field]: value },
    seen: [...run.seen, inbound.id],
    stepId: nextId ?? run.stepId,
    done: nextId === null,
    handoff: !!nextStep?.handoff,
  };
  if (nextStep && nextStep.next === null && !nextStep.field) next.done = true;
  return { run: next, suggestion: suggest(flow, next), accepted: true };
}
