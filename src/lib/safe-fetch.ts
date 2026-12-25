// WP-SEC-02: SSRF-safe HTML fetch for caller-influenced URLs (enrichment scraper).
// WP-SEC-04: same guard, media variant (safeFetchMedia) for the WhatsApp mediaProxy, with one optional
// owner-configured exact host:port exception (SafeFetchOptions.allowInternalHost) for an internal Evolution API.
//
// Policy (see docs/work-packets/planning/WP-SEC-02-SCRAPER-SSRF-GUARD.md):
//  - http/https only, port 80/443 only (an explicit other port is refused; real company sites
//    live on the defaults, and this removes the port-scan primitive). No userinfo.
//  - every address the host resolves to must be public; one private answer rejects the host.
//  - the connection is pinned to the validated address (custom `lookup` on http(s).request), so a
//    second DNS answer cannot redirect the connection. Host header and TLS SNI keep the hostname.
//  - redirects are followed manually: max 3 hops, each hop fully revalidated, https->http refused.
//  - total timeout, streamed size cap, text/html or application/xhtml+xml only.
//  - callers only ever see a generic SafeFetchError message; resolver/socket detail never leaves.
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

export const SAFE_FETCH_DEFAULTS = { timeoutMs: 8000, maxBytes: 1024 * 1024, maxRedirects: 3 };
const GENERIC = 'Unable to fetch the requested URL';

export class SafeFetchError extends Error {
  /** Internal reason for logs/tests only; never put it in an API response. */
  readonly reason: string;
  constructor(reason: string) { super(GENERIC); this.name = 'SafeFetchError'; this.reason = reason; }
}

export type ResolvedAddress = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;
export type TransportRequest = { url: URL; address: string; family: 4 | 6; headers: Record<string, string>; signal: AbortSignal };
export type TransportResponse = { status: number; headers: Record<string, string | undefined>; body: AsyncIterable<Uint8Array>; destroy(): void };
export type Transport = (req: TransportRequest) => Promise<TransportResponse>;
export type SafeFetchOptions = { resolver?: Resolver; transport?: Transport; timeoutMs?: number; maxBytes?: number; maxRedirects?: number; headers?: Record<string, string>;
  /** WP-SEC-04: exact owner-configured host+port that may bypass the port and private-address checks (and nothing else). */
  allowInternalHost?: { hostname: string; port: number } };

function effectivePort(url: URL): number { return url.port ? Number(url.port) : url.protocol === 'https:' ? 443 : 80; }
function isInternalException(url: URL, ex?: SafeFetchOptions['allowInternalHost']): boolean {
  return !!ex && url.hostname.replace(/^\[|\]$/g, '').toLowerCase() === ex.hostname.toLowerCase() && effectivePort(url) === ex.port;
}

function v4ToInt(ip: string): number | null {
  const p = ip.split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const v = Number(part);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

const V4_BLOCKED: Array<[string, number]> = [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
];

export function isPublicIPv4(ip: string): boolean {
  const n = v4ToInt(ip);
  if (n === null) return false;
  for (const [base, bits] of V4_BLOCKED) {
    const b = v4ToInt(base)!;
    const size = 2 ** (32 - bits);
    if (Math.floor(n / size) === Math.floor(b / size)) return false;
  }
  return true;
}

function parseIPv6(input: string): number[] | null {
  let s = input.split('%')[0];
  if (!net.isIPv6(s)) return null;
  const dot = s.lastIndexOf('.');
  if (dot !== -1) {
    const cut = s.lastIndexOf(':');
    const n = v4ToInt(s.slice(cut + 1));
    if (n === null) return null;
    s = `${s.slice(0, cut + 1)}${Math.floor(n / 65536).toString(16)}:${(n % 65536).toString(16)}`;
  }
  const [head, tail] = s.split('::');
  const h = head ? head.split(':') : [];
  const t = tail === undefined ? [] : tail ? tail.split(':') : [];
  if (tail === undefined && h.length !== 8) return null;
  const fill = 8 - h.length - t.length;
  if (fill < 0) return null;
  const groups = [...h, ...Array(tail === undefined ? 0 : fill).fill('0'), ...t].map(g => parseInt(g, 16));
  return groups.length === 8 && groups.every(g => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

export function isPublicIPv6(ip: string): boolean {
  const g = parseIPv6(ip);
  if (!g) return false;
  // IPv4-mapped (::ffff:a.b.c.d) -> judge the embedded IPv4 address.
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return isPublicIPv4(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  // Only global unicast 2000::/3 can be public; this drops ::, ::1, fc00::/7, fe80::/10, ff00::/8,
  // NAT64 64:ff9b::/96, IPv4-compatible ::/96 and everything unallocated.
  if ((g[0] & 0xe000) !== 0x2000) return false;
  if (g[0] === 0x2001 && (g[1] === 0x0db8 || g[1] < 0x0200)) return false; // documentation, Teredo, 2001::/23 IETF protocol assignments
  if (g[0] === 0x2002) return false; // 6to4 (embeds arbitrary IPv4)
  if (g[0] === 0x3fff && (g[1] & 0xf000) === 0) return false; // documentation
  return true;
}

export function isPublicIp(ip: string): boolean {
  const v = net.isIP(ip);
  return v === 4 ? isPublicIPv4(ip) : v === 6 ? isPublicIPv6(ip) : false;
}

/** Validate scheme/port/userinfo/host shape. Returns the parsed URL or throws. Does not resolve DNS. */
export function validateUrlShape(raw: string, ex?: SafeFetchOptions['allowInternalHost']): URL {
  let url: URL;
  try { url = new URL(raw); } catch { throw new SafeFetchError('invalid-url'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new SafeFetchError('scheme');
  if (url.username || url.password) throw new SafeFetchError('userinfo');
  const exempt = isInternalException(url, ex);
  if (!exempt && url.port !== '' && url.port !== '80' && url.port !== '443') throw new SafeFetchError('port');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new SafeFetchError('host');
  // WHATWG URL has already canonicalised decimal/octal/hex/short IPv4 forms into dotted quads.
  if (exempt) return url;
  if (net.isIP(host)) { if (!isPublicIp(host)) throw new SafeFetchError('private-literal'); }
  else {
    // Anything that still looks numeric but is not a canonical IP is refused rather than resolved.
    if (/^[0-9.x]+$/i.test(host) || host === 'localhost' || host.endsWith('.localhost')) throw new SafeFetchError('host');
  }
  return url;
}

const defaultResolver: Resolver = async hostname => {
  const rows = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return rows.map(r => ({ address: r.address, family: r.family }));
};

/** `lookup` option that ignores DNS and answers with the already validated address (handles both callback shapes). */
export function pinnedLookup(address: string, family: 4 | 6) {
  return (_host: string, options: any, cb?: any) => {
    const callback = typeof options === 'function' ? options : cb;
    if (options && typeof options === 'object' && options.all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  };
}

export const defaultTransport: Transport = ({ url, address, family, headers, signal }) => new Promise((resolve, reject) => {
  const mod = url.protocol === 'https:' ? https : http;
  const req = mod.request({
    protocol: url.protocol, hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || undefined,
    path: `${url.pathname}${url.search}`, method: 'GET', headers, signal,
    lookup: pinnedLookup(address, family) as any, // pin: connect only to the validated address
    agent: false,
  }, res => {
    const h: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(res.headers)) h[k] = Array.isArray(v) ? v[0] : v;
    resolve({ status: res.statusCode || 0, headers: h, body: res as AsyncIterable<Uint8Array>, destroy: () => res.destroy() });
  });
  req.on('error', reject);
  req.end();
});

async function resolvePublic(hostname: string, resolver: Resolver, exempt = false): Promise<ResolvedAddress> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (net.isIP(host)) return { address: host, family: net.isIP(host) };
  let rows: ResolvedAddress[];
  try { rows = await resolver(host); } catch { throw new SafeFetchError('dns'); }
  if (!Array.isArray(rows) || rows.length === 0) throw new SafeFetchError('dns-empty');
  if (!exempt && !rows.every(r => isPublicIp(r.address))) throw new SafeFetchError('non-public-address'); // ANY private answer rejects
  return rows[0];
}

const HTML_TYPE = /^(text\/html|application\/xhtml\+xml)\s*(;|$)/i;
/** WP-SEC-04: media types the WhatsApp proxy may relay (image, audio, video, pdf). JSON/HTML/etc. are refused. */
export const MEDIA_TYPE = /^(image|audio|video)\/[a-z0-9][a-z0-9!#$&^_.+-]*\s*(;|$)|^application\/pdf\s*(;|$)/i;
export const SAFE_FETCH_MEDIA_DEFAULTS = { timeoutMs: 20000, maxBytes: 4_400_000, maxRedirects: 3 };

async function safeFetchCore(rawUrl: string, opts: SafeFetchOptions, accept: string, typeOk: RegExp, defaults: { timeoutMs: number; maxBytes: number; maxRedirects: number }): Promise<{ url: string; body: Buffer; contentType: string }> {
  const resolver = opts.resolver ?? defaultResolver;
  const transport = opts.transport ?? defaultTransport;
  const timeoutMs = opts.timeoutMs ?? defaults.timeoutMs;
  const maxBytes = opts.maxBytes ?? defaults.maxBytes;
  const maxRedirects = opts.maxRedirects ?? defaults.maxRedirects;
  const ex = opts.allowInternalHost;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, rej) => { timer = setTimeout(() => { controller.abort(); rej(new SafeFetchError('timeout')); }, timeoutMs); });
  const work = (async () => {
    let url = validateUrlShape(rawUrl, ex);
    for (let hop = 0; ; hop++) {
      const addr = await resolvePublic(url.hostname, resolver, isInternalException(url, ex));
      let res: TransportResponse;
      try {
        res = await transport({ url, address: addr.address, family: addr.family === 6 ? 6 : 4, signal: controller.signal,
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36', Accept: accept, 'Accept-Encoding': 'identity', ...(opts.headers || {}) } });
      } catch (e) { if (e instanceof SafeFetchError) throw e; throw new SafeFetchError('transport'); }
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        res.destroy();
        const loc = res.headers.location;
        if (!loc) throw new SafeFetchError('redirect-no-location');
        if (hop >= maxRedirects) throw new SafeFetchError('too-many-redirects');
        let next: URL;
        try { next = new URL(loc, url); } catch { throw new SafeFetchError('redirect-invalid'); }
        if (url.protocol === 'https:' && next.protocol === 'http:') throw new SafeFetchError('downgrade');
        url = validateUrlShape(next.toString(), ex); // full revalidation (scheme, port, userinfo, literal); DNS re-checked next loop
        continue;
      }
      if (res.status < 200 || res.status >= 300) { res.destroy(); throw new SafeFetchError('status'); }
      const contentType = res.headers['content-type'] || '';
      if (!typeOk.test(contentType)) { res.destroy(); throw new SafeFetchError('content-type'); }
      const declared = Number(res.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) { res.destroy(); throw new SafeFetchError('too-large'); }
      const chunks: Uint8Array[] = []; let total = 0;
      try {
        for await (const chunk of res.body) {
          total += chunk.byteLength;
          if (total > maxBytes) { res.destroy(); throw new SafeFetchError('too-large'); }
          chunks.push(chunk);
        }
      } catch (e) { res.destroy(); if (e instanceof SafeFetchError) throw e; throw new SafeFetchError('body'); }
      return { url: url.toString(), body: Buffer.concat(chunks.map(c => Buffer.from(c))), contentType };
    }
  })();
  work.catch(() => {}); // avoid unhandled rejection if the deadline wins the race
  try { return await Promise.race([work, deadline]); }
  catch (e) { controller.abort(); throw e instanceof SafeFetchError ? e : new SafeFetchError('unexpected'); }
  finally { if (timer) clearTimeout(timer); }
}

/** Fetch an HTML page safely. Resolves to { url, html } or throws SafeFetchError (generic message). */
export async function safeFetchHtml(rawUrl: string, opts: SafeFetchOptions = {}): Promise<{ url: string; html: string }> {
  const r = await safeFetchCore(rawUrl, opts, 'text/html,application/xhtml+xml', HTML_TYPE, SAFE_FETCH_DEFAULTS);
  return { url: r.url, html: r.body.toString('utf8') };
}

/** Fetch image/audio/video/pdf bytes safely (WhatsApp mediaProxy). Throws SafeFetchError (reason 'too-large' on cap). */
export async function safeFetchMedia(rawUrl: string, opts: SafeFetchOptions = {}): Promise<{ url: string; body: Buffer; contentType: string }> {
  return safeFetchCore(rawUrl, opts, 'image/*,audio/*,video/*,application/pdf', MEDIA_TYPE, SAFE_FETCH_MEDIA_DEFAULTS);
}
