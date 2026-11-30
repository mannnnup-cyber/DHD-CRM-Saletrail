import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext';
import { LogIn, ShieldCheck, Mail, Loader2, Crown, Eye, EyeOff } from 'lucide-react';

const Login: React.FC = () => {
  const { login } = useApp();

  // Login state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showSetupPassword, setShowSetupPassword] = useState(false);
  const [showSetupConfirm, setShowSetupConfirm] = useState(false);

  // First-time setup state
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [setupName, setSetupName] = useState('');
  const [setupEmail, setSetupEmail] = useState('support@dirtyhanddesigns.com');
  const [setupPassword, setSetupPassword] = useState('');
  const [setupConfirm, setSetupConfirm] = useState('');
  const [setupLoading, setSetupLoading] = useState(false);
  const [setupError, setSetupError] = useState('');
  const [setupDone, setSetupDone] = useState(false);

  // Check if any owner account exists
  useEffect(() => {
    fetch('/api/users?action=setupStatus')
      .then(r => r.json())
      .then(d => {
        setNeedsSetup(!!d.needsSetup);
        setCheckingSetup(false);
      })
      .catch(() => setCheckingSetup(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    const ok = await login(email, password);
    if (!ok) setError('Invalid email or password');
    setLoading(false);
  };

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (setupPassword !== setupConfirm) { setSetupError('Passwords do not match'); return; }
    if (setupPassword.length < 8) { setSetupError('Password must be at least 8 characters'); return; }
    setSetupLoading(true);
    setSetupError('');
    try {
      const r = await fetch('/api/users?action=createOwner', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: setupName, email: setupEmail, password: setupPassword })
      });
      const data = await r.json();
      if (data.success) {
        setSetupDone(true);
        setNeedsSetup(false);
        setEmail(setupEmail);
      } else {
        setSetupError(data.error || 'Setup failed');
      }
    } catch {
      setSetupError('Network error — check your connection');
    }
    setSetupLoading(false);
  };

  if (checkingSetup) {
    return (
      <div className="min-h-screen bg-surface-0 flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-gold animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-surface-1 to-navy-ink flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-surface-1 rounded-2xl border border-line shadow-2xl overflow-hidden">
        <div className="p-8">

          {/* Logo — FollOps gold F on navy (Phase 2) */}
          <div className="flex justify-center mb-8">
            <div className="w-16 h-16 bg-gold rounded-2xl flex items-center justify-center shadow-lg shadow-gold/20">
              <span className="font-black text-navy-ink text-2xl font-display">F</span>
            </div>
          </div>

          {/* First-time setup */}
          {needsSetup ? (
            <>
              <div className="text-center mb-8">
                <h1 className="text-2xl font-bold text-text-hi mb-2 font-display">Welcome to FollOps</h1>
                <p className="text-text-mid text-sm">Create your owner account to get started</p>
              </div>

              {setupDone ? (
                <div className="text-center space-y-4">
                  <div className="w-14 h-14 rounded-full bg-ok/20 border border-ok/30 flex items-center justify-center mx-auto">
                    <Crown className="w-7 h-7 text-ok" />
                  </div>
                  <p className="text-ok font-medium">Owner account created!</p>
                  <p className="text-text-mid text-sm">Your email has been pre-filled below. Enter your password to log in.</p>
                  <button onClick={() => setNeedsSetup(false)}
                    className="w-full bg-gold hover:bg-gold-soft text-navy-ink font-bold py-3 rounded-xl transition-all">
                    Go to Login
                  </button>
                </div>
              ) : (
                <form onSubmit={handleSetup} className="space-y-5">
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">Your Name</label>
                    <input type="text" value={setupName} onChange={e => setSetupName(e.target.value)} required
                      placeholder="e.g. FollOps Admin"
                      className="w-full bg-surface-2 border border-line rounded-xl py-3 px-4 text-text-hi placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">Owner Email</label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-low" />
                      <input type="email" value={setupEmail} onChange={e => setSetupEmail(e.target.value)} required
                        className="w-full bg-surface-2 border border-line rounded-xl py-3 pl-10 pr-4 text-text-hi placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">Password</label>
                    <div className="relative">
                      <input type={showSetupPassword ? 'text' : 'password'} value={setupPassword} onChange={e => setSetupPassword(e.target.value)} required
                        placeholder="Min. 8 characters"
                        className="w-full bg-surface-2 border border-line rounded-xl py-3 pl-4 pr-11 text-text-hi placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                      <button type="button" onClick={() => setShowSetupPassword(v => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-text-low hover:text-text-mid transition-colors">
                        {showSetupPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-text-mid mb-1.5">Confirm Password</label>
                    <div className="relative">
                      <input type={showSetupConfirm ? 'text' : 'password'} value={setupConfirm} onChange={e => setSetupConfirm(e.target.value)} required
                        placeholder="Repeat password"
                        className="w-full bg-surface-2 border border-line rounded-xl py-3 pl-4 pr-11 text-text-hi placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50" />
                      <button type="button" onClick={() => setShowSetupConfirm(v => !v)}
                        className="absolute right-3 top-1/2 -translate-y-1/2 text-text-low hover:text-text-mid transition-colors">
                        {showSetupConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {setupError && <p className="text-danger text-sm text-center">{setupError}</p>}

                  <button type="submit" disabled={setupLoading}
                    className="w-full bg-gold hover:bg-gold-soft disabled:opacity-60 text-navy-ink font-bold py-4 rounded-xl shadow-lg shadow-gold/20 transition-all flex items-center justify-center gap-2">
                    {setupLoading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Crown className="w-5 h-5" />}
                    {setupLoading ? 'Creating account…' : 'Create Owner Account'}
                  </button>

                  <p className="text-center text-xs text-text-low">
                    This creates the primary admin account. Team members are invited from Settings → Team.
                  </p>
                </form>
              )}
            </>
          ) : (
            /* Normal login */
            <>
              <div className="text-center mb-10">
                <h1 className="text-2xl font-bold text-text-hi mb-2 font-display">FollOps</h1>
                <p className="text-text-mid">Never miss the next opportunity</p>
              </div>

              <form onSubmit={handleLogin} className="space-y-6">
                <div>
                  <label className="block text-sm font-medium text-text-mid mb-2">Email</label>
                  <div className="relative">
                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-text-low" />
                    <input type="email" value={email} onChange={e => setEmail(e.target.value)} required
                      placeholder="you@example.com" autoComplete="email"
                      className="w-full bg-surface-2 border border-line rounded-xl py-3 pl-11 pr-4 text-text-hi placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50 transition-all" />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-sm font-medium text-text-mid">Password</label>
                  </div>
                  <div className="relative">
                    <LogIn className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-text-low" />
                    <input type={showPassword ? 'text' : 'password'} value={password} onChange={e => setPassword(e.target.value)} required
                      placeholder="••••••••" autoComplete="current-password"
                      className="w-full bg-surface-2 border border-line rounded-xl py-3 pl-11 pr-11 text-text-hi placeholder-text-low focus:outline-none focus:ring-2 focus:ring-gold/50 transition-all" />
                    <button type="button" onClick={() => setShowPassword(v => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-text-low hover:text-text-mid transition-colors">
                      {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                    </button>
                  </div>
                </div>

                {error && <p className="text-danger text-sm text-center">{error}</p>}

                <button type="submit" disabled={loading}
                  className="w-full bg-gold hover:bg-gold-soft disabled:opacity-60 text-navy-ink font-bold py-4 rounded-xl shadow-lg shadow-gold/20 transition-all flex items-center justify-center gap-2">
                  {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : null}
                  {loading ? 'Signing in…' : 'Sign In'}
                </button>
              </form>

              <p className="mt-6 text-center text-xs text-text-low">
                Forgot your password? Ask your administrator to reset it in Settings → Team.
              </p>
              <p className="mt-2 text-center text-xs text-text-low">
                FollOps by Dirty Hand Designs
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

export default Login;
