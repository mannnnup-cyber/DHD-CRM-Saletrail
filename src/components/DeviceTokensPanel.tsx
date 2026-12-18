import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Copy, Check } from 'lucide-react';
import { authHeaders } from '../lib/auth';

interface TokenRow { id: string; label: string; device_phone: string | null; token_prefix: string; last_used_at: string | null; revoked_at: string | null }

/**
 * Owner-only management of per-phone companion tokens (WP-SEC-05). The raw token is shown exactly once,
 * right after creation. Non-owners get a 403 from the API and the panel renders nothing.
 */
const digitsLen = (v: string) => v.replace(/\D/g, '').length;

const DeviceTokensPanel: React.FC = () => {
  const [tokens, setTokens] = useState<TokenRow[] | null>(null);
  const [label, setLabel] = useState('');
  const [phone, setPhone] = useState('');
  const [fresh, setFresh] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/whatsapp?action=deviceTokenList', { headers: authHeaders() });
      if (!r.ok) { setTokens(null); return; }
      const d = await r.json();
      setTokens(Array.isArray(d.tokens) ? d.tokens : null);
    } catch { setTokens(null); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  if (tokens === null) return null;

  const create = async () => {
    setBusy(true); setError(''); setFresh('');
    try {
      const r = await fetch('/api/whatsapp?action=deviceTokenCreate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ label, devicePhone: phone }),
      });
      const d = await r.json();
      if (!r.ok || !d.success) { setError(d.error || 'Could not create the token.'); return; }
      setFresh(d.token); setLabel(''); setPhone('');
      await load();
    } catch { setError('Could not create the token.'); } finally { setBusy(false); }
  };
  const revoke = async (id: string) => {
    setError('');
    const r = await fetch('/api/whatsapp?action=deviceTokenRevoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders() },
      body: JSON.stringify({ id }),
    });
    if (!r.ok) setError('Could not revoke the token.');
    await load();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(fresh); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* clipboard unavailable */ }
  };

  return (
    <div className="mt-5 pt-4 border-t border-gray-800">
      <div className="flex items-center gap-2 mb-2">
        <KeyRound className="w-4 h-4 text-amber-400" />
        <h4 className="text-sm font-semibold text-white">Phone access tokens</h4>
      </div>
      <p className="text-xs text-gray-400 mb-3">Create one token per phone (enter the phone number the app uses) and paste it into the app's Device token setting. Revoke it here if a phone is lost.</p>
      <div className="flex gap-2 mb-2">
        <input value={label} onChange={e => setLabel(e.target.value)} maxLength={80} placeholder="Label (e.g. Sales phone 1)" className="flex-1 min-w-0 bg-gray-800 rounded-lg px-2.5 py-1.5 text-xs text-white" />
        <input value={phone} onChange={e => setPhone(e.target.value)} placeholder="Phone (required)" className="w-28 bg-gray-800 rounded-lg px-2.5 py-1.5 text-xs text-white" />
        <button onClick={create} disabled={busy || !label.trim() || digitsLen(phone) < 7} className="px-3 py-1.5 text-xs rounded-lg bg-amber-500 text-black disabled:opacity-50">Create</button>
      </div>
      {error && <p className="text-xs text-red-400 mb-2">{error}</p>}
      {fresh && (
        <div className="bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 mb-2">
          <p className="text-xs text-amber-300 mb-1">Copy this token now. It will not be shown again.</p>
          <div className="flex items-center gap-2">
            <code className="text-xs text-amber-400 break-all flex-1">{fresh}</code>
            <button onClick={copy} className="shrink-0 w-7 h-7 rounded-md bg-gray-700 text-gray-300 flex items-center justify-center" aria-label="Copy token">
              {copied ? <Check className="w-3.5 h-3.5 text-green-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
      )}
      <ul className="space-y-1.5">
        {tokens.map(t => (
          <li key={t.id} className="flex items-center justify-between gap-2 text-xs text-gray-300 bg-gray-800 rounded-lg px-2.5 py-1.5">
            <span className="min-w-0 truncate">
              {t.label} <span className="text-gray-500">{t.token_prefix}…{t.device_phone ? ` · ${t.device_phone}` : ''}</span>
              <span className="block text-gray-500">{t.revoked_at ? 'Revoked' : t.last_used_at ? `Last used ${new Date(t.last_used_at).toLocaleString()}` : 'Never used'}</span>
            </span>
            {!t.revoked_at && <button onClick={() => revoke(t.id)} className="shrink-0 text-red-400 hover:text-red-300">Revoke</button>}
          </li>
        ))}
      </ul>
    </div>
  );
};

export default DeviceTokensPanel;
