import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AlertCircle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react';
import { authHeaders } from '../lib/auth';
import { formatPairingCode, normalizePairingNumber } from '../lib/whatsapp/reconnect-server';

/**
 * Re-links the CRM's saved WhatsApp (Evolution) instance after it drops, by QR code or
 * by pairing code (for when the business phone can't scan its own screen).
 * Nothing is deleted: history, webhook and instance name stay as they are.
 * Owner/manager only — the backend enforces it; callers should hide the entry point for others.
 */

type Method = 'qr' | 'code';
type Phase = 'confirm' | 'idle' | 'loading' | 'ready' | 'connected' | 'error';

const REFRESH_MS = 8000; // Evolution rotates the QR / pairing code about every 45s; always show the newest
const POLL_MS = 3000;
const MAX_WAIT_MS = 5 * 60 * 1000; // stop retrying after 5 minutes instead of looping forever

interface Props {
  onClose: () => void;
  /** Called once when the provider reports the instance is connected again. */
  onConnected: () => void;
  /**
   * The phone shows as connected but no messages arrive (a stale session). Asks for confirmation, then
   * ends that session so a fresh QR / pairing code can be issued. Chats and settings are not changed.
   */
  relink?: boolean;
}

/** Same-origin POST to the reconnect endpoints with the current user's auth. */
const reconnectFetch = (action: 'reconnect' | 'reconnectState', body?: unknown) =>
  fetch(`/api/whatsapp?action=${action}`, {
    method: 'POST',
    headers: { ...authHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    redirect: 'error',
    credentials: 'same-origin',
  });

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

export default function WhatsAppReconnect({ onClose, onConnected, relink = false }: Props) {
  const [method, setMethod] = useState<Method>('qr');
  const [phase, setPhase] = useState<Phase>(relink ? 'confirm' : 'idle');
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [needsLink, setNeedsLink] = useState(false);

  const dialogRef = useRef<HTMLDivElement>(null);
  const seq = useRef(0); // ignore responses from superseded requests
  const startedAt = useRef(Date.now());
  const pollBusy = useRef(false);
  const relinkPending = useRef(false); // true until the stale session has been ended and a code issued
  const phoneDigitsRef = useRef<string | null>(null);
  const onConnectedRef = useRef(onConnected);
  onConnectedRef.current = onConnected;

  const markConnected = useCallback(() => {
    seq.current += 1;
    setPhase('connected');
    setError(null);
    onConnectedRef.current();
  }, []);

  /** silent = background QR refresh: keep showing the current code instead of a spinner. */
  const request = useCallback(async (m: Method, opts: { silent?: boolean; phoneDigits?: string; relink?: boolean } = {}) => {
    const mine = ++seq.current;
    if (opts.relink) relinkPending.current = true;
    if (!opts.silent) { setPhase('loading'); setError(null); setNeedsLink(false); }
    try {
      const r = await reconnectFetch('reconnect', {
        ...(m === 'code' ? { method: 'code', phone: opts.phoneDigits } : { method: 'qr' }),
        ...(opts.relink ? { relink: true } : {}),
      });
      const data = await r.json().catch(() => ({}));
      if (mine !== seq.current) return;
      if (data?.success && data.connected) { markConnected(); return; }
      if (data?.success) {
        relinkPending.current = false;
        if (m === 'qr') setQrCode(data.qrCode || null);
        else setPairingCode(data.pairingCode || null);
        if (!opts.silent) startedAt.current = Date.now();
        setPhase('ready');
        return;
      }
      // A failed background refresh keeps the code that is already on screen.
      if (opts.silent && !data?.needsLink) return;
      setNeedsLink(!!data?.needsLink);
      setError(typeof data?.error === 'string' ? data.error : 'Could not reach WhatsApp. Try again.');
      setPhase('error');
    } catch {
      if (mine !== seq.current) return;
      if (opts.silent) return;
      setError('Could not reach the CRM server. Check your connection and try again.');
      setPhase('error');
    }
  }, [markConnected]);

  // Start with a QR code straight away — the common case.
  useEffect(() => {
    if (!relink) void request('qr');
    return () => { seq.current += 1; };
  }, [request, relink]);

  // While a code is on screen, ask the provider every few seconds whether the phone has linked.
  useEffect(() => {
    if (phase !== 'ready') return;
    const tick = async () => {
      if (pollBusy.current) return;
      if (Date.now() - startedAt.current > MAX_WAIT_MS) {
        seq.current += 1;
        setError('This took too long, so the code stopped refreshing. Start again when your phone is ready.');
        setPhase('error');
        return;
      }
      pollBusy.current = true;
      const mine = seq.current;
      try {
        const r = await reconnectFetch('reconnectState');
        const data = await r.json().catch(() => ({}));
        if (mine === seq.current && data?.success && data.connected) markConnected();
      } catch { /* transient — the next tick retries */ }
      finally { pollBusy.current = false; }
    };
    const id = setInterval(tick, POLL_MS);
    return () => clearInterval(id);
  }, [phase, markConnected]);

  // Keep the newest QR / pairing code on screen: Evolution replaces them every ~45s, and a code
  // typed from an older screen is rejected by WhatsApp ("incorrect" / "expired").
  const hasCode = method === 'qr' ? !!qrCode : !!pairingCode;
  useEffect(() => {
    if (phase !== 'ready' || !hasCode) return;
    const id = setInterval(() => {
      if (method === 'qr') void request('qr', { silent: true });
      else if (phoneDigitsRef.current) void request('code', { silent: true, phoneDigits: phoneDigitsRef.current });
    }, REFRESH_MS);
    return () => clearInterval(id);
  }, [phase, hasCode, method, request]);

  // Focus management: move focus in, trap Tab, hand focus back to the opener on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    dialogRef.current?.focus();
    return () => { opener?.focus?.(); };
  }, []);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.stopPropagation(); onClose(); return; }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };

  const selectMethod = (m: Method) => {
    if (m === method) return;
    seq.current += 1; // drop anything still in flight for the other tab
    setMethod(m);
    setQrCode(null);
    setPairingCode(null);
    setError(null);
    setNeedsLink(false);
    startedAt.current = Date.now();
    if (m === 'qr') void request('qr');
    else setPhase('idle'); // phone number is kept so switching tabs never loses it
  };

  const phoneDigits = normalizePairingNumber(phone);
  phoneDigitsRef.current = phoneDigits;
  const getCode = () => { if (phoneDigits) void request('code', { phoneDigits }); };
  const busy = phase === 'loading';

  const tabClass = (active: boolean) =>
    `flex-1 min-h-[44px] rounded-lg px-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400 ${active ? 'bg-green-600 text-white' : 'bg-gray-800 text-gray-300 hover:bg-gray-700'}`;
  const primaryBtn = 'inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-green-600 px-4 text-sm font-medium text-white transition-colors hover:bg-green-700 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400';
  const secondaryBtn = 'inline-flex w-full min-h-[44px] items-center justify-center gap-2 rounded-lg bg-gray-800 px-4 text-sm font-medium text-white transition-colors hover:bg-gray-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="wa-reconnect-title"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-gray-800 bg-gray-900 p-5 outline-none"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="wa-reconnect-title" className="text-lg font-bold text-white">{relink ? 'Re-link WhatsApp' : 'Reconnect WhatsApp'}</h2>
            <p className="mt-1 text-sm text-gray-400">Re-link the business phone. Your chats, labels and settings are not changed.</p>
          </div>
          <button type="button" aria-label="Close reconnect dialog" onClick={onClose} className="-mr-2 -mt-2 flex h-11 w-11 items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-green-400">
            <X className="h-5 w-5" />
          </button>
        </div>

        {phase === 'confirm' && (
          <div className="space-y-4">
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-amber-200">
              <p className="font-semibold">Re-link the business phone?</p>
              <p className="mt-1">WhatsApp looks connected but is not passing messages on. This ends the stale link, then you scan a QR code (or use a code) on the business phone straight away. Chats, history and settings are kept. Messages sent while it is unlinked are not received.</p>
            </div>
            <button type="button" className={primaryBtn} onClick={() => { startedAt.current = Date.now(); void request('qr', { relink: true }); }}>
              <RefreshCw className="h-4 w-4" /> Re-link now
            </button>
          </div>
        )}

        {phase !== 'connected' && phase !== 'confirm' && (
          <div role="tablist" aria-label="Reconnect method" className="flex gap-2">
            <button type="button" role="tab" aria-selected={method === 'qr'} className={tabClass(method === 'qr')} onClick={() => selectMethod('qr')}>Scan QR code</button>
            <button type="button" role="tab" aria-selected={method === 'code'} className={tabClass(method === 'code')} onClick={() => selectMethod('code')}>Use a code</button>
          </div>
        )}

        {phase === 'connected' && (
          <div role="status" className="space-y-4 py-2 text-center">
            <CheckCircle2 className="mx-auto h-12 w-12 text-green-400" />
            <div>
              <p className="font-semibold text-green-400">WhatsApp is connected again</p>
              <p className="mt-1 text-sm text-gray-400">New messages will start arriving in the inbox.</p>
            </div>
            <button type="button" className={primaryBtn} onClick={onClose}>Done</button>
          </div>
        )}

        {phase !== 'connected' && phase !== 'confirm' && method === 'qr' && (
          <div className="space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-300">
              <li>On the business phone open WhatsApp → <strong>Linked devices</strong>.</li>
              <li>Tap <strong>Link a device</strong> and scan the code below.</li>
            </ol>
            <div className="flex min-h-[15rem] items-center justify-center rounded-xl bg-white p-3">
              {qrCode
                ? <img src={qrCode} alt="WhatsApp link QR code" className="h-56 w-56" />
                : busy
                  ? <Loader2 className="h-8 w-8 animate-spin text-gray-500" aria-label="Loading QR code" />
                  : <span className="px-4 text-center text-sm text-gray-500">No QR code available</span>}
            </div>
            {phase === 'ready' && qrCode && (
              <p className="text-center text-xs text-gray-400">This code refreshes by itself — scan the one on screen right now.</p>
            )}
            <p className="text-xs text-gray-500">Scanning from the same phone? Switch to <strong>Use a code</strong>.</p>
          </div>
        )}

        {phase !== 'connected' && phase !== 'confirm' && method === 'code' && (
          <div className="space-y-3">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-300">
              <li>Enter the business WhatsApp number and get a code.</li>
              <li>On that phone open WhatsApp → <strong>Linked devices</strong> → <strong>Link a device</strong> → <strong>Link with phone number instead</strong>, then type the code.</li>
            </ol>
            <div>
              <label htmlFor="wa-reconnect-phone" className="mb-1 block text-sm text-gray-300">Business WhatsApp number</label>
              <input
                id="wa-reconnect-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                value={phone}
                onChange={e => setPhone(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter' && phoneDigits && !busy) { e.preventDefault(); getCode(); } }}
                aria-describedby="wa-reconnect-phone-hint"
                placeholder="18765551234"
                className="min-h-[44px] w-full rounded-lg border border-gray-700 bg-gray-800 px-3 text-white placeholder-gray-500 outline-none focus:border-green-500/60"
              />
              <p id="wa-reconnect-phone-hint" className="mt-1 text-xs text-gray-500">Country code first, no +. This must be the phone that is being linked, not a customer's.</p>
            </div>
            {pairingCode && phase !== 'loading' && (
              <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 text-center">
                <p className="text-xs text-green-300">Type this code into WhatsApp</p>
                <p className="mt-1 select-all font-mono text-3xl font-bold tracking-widest text-white" aria-label={`Pairing code ${pairingCode.split('').join(' ')}`}>{formatPairingCode(pairingCode)}</p>
                <p className="mt-2 text-xs text-gray-400">This code changes about every 45 seconds and updates here by itself. Type the one on screen right now; if WhatsApp rejects it, check this screen for the new one.</p>
              </div>
            )}
            <button type="button" className={primaryBtn} onClick={getCode} disabled={!phoneDigits || busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {busy ? 'Requesting code…' : pairingCode ? 'Get a new code' : 'Get pairing code'}
            </button>
          </div>
        )}

        {phase === 'ready' && (
          <p role="status" className="flex items-center justify-center gap-2 text-sm text-amber-400">
            <Loader2 className="h-4 w-4 animate-spin" /> Waiting for your phone to link…
          </p>
        )}

        {phase === 'error' && error && (
          <div role="alert" className="space-y-3 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
            <p className="flex items-start gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> <span>{error}</span></p>
            {!needsLink && (
              <button type="button" className={secondaryBtn} onClick={() => (method === 'code' ? (phoneDigits ? getCode() : undefined) : void request('qr', { relink: relinkPending.current }))}>
                <RefreshCw className="h-4 w-4" /> Try again
              </button>
            )}
          </div>
        )}

        {phase !== 'connected' && (
          <button type="button" className={secondaryBtn} onClick={onClose}>Close</button>
        )}
      </div>
    </div>
  );
}
