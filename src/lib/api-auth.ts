import { createClient } from '@supabase/supabase-js';
import type { VercelRequest, VercelResponse } from '@vercel/node';

// Shared session gate for CRM endpoints (WP-SEC-01). Same contract as authenticate() in
// api/users.ts (Bearer token -> Supabase getUser -> active user_profiles row -> optional
// role check), extracted so api/contacts.ts, api/crm.ts and api/tasks.ts can reuse it
// without importing across entry points. api/users.ts is intentionally untouched.
// Writes the 401/403/503 response and returns null when the caller is not permitted.
export const MANAGER_ROLES = ['owner', 'manager'];
export interface ApiCaller { userId: string; email: string; role: string }

export async function authenticateRequest(
  req: VercelRequest,
  res: VercelResponse,
  allowedRoles?: string[],
): Promise<ApiCaller | null> {
  res.setHeader('Cache-Control', 'private, no-store');
  const header = req.headers?.authorization;
  const token = typeof header === 'string' && header.length <= 8192 && header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) { res.status(401).json({ success: false, error: 'Authentication required' }); return null; }
  const url = process.env.SUPABASE_PROJECT_URL || process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  const secret = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !anon || !secret) { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return null; }
  try {
    const options = { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } };
    const { data: userData, error: jwtError } = await createClient(url, anon, options).auth.getUser(token);
    if (jwtError || !userData?.user) { res.status(401).json({ success: false, error: 'Invalid or expired session. Please log in again.' }); return null; }
    const { data: profile, error: profileError } = await createClient(url, secret, options)
      .from('user_profiles').select('id, email, role, is_active').eq('id', userData.user.id).eq('is_active', true).maybeSingle();
    if (profileError) { res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' }); return null; }
    if (!profile || profile.id !== userData.user.id || profile.is_active !== true) { res.status(403).json({ success: false, error: 'Account not found or inactive' }); return null; }
    if (allowedRoles && !allowedRoles.includes(profile.role)) { res.status(403).json({ success: false, error: 'Insufficient permissions' }); return null; }
    return { userId: profile.id, email: profile.email, role: profile.role };
  } catch {
    res.status(503).json({ success: false, error: 'Authentication is temporarily unavailable' });
    return null;
  }
}
