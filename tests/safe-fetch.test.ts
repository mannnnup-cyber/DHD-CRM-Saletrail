import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { safeFetchMedia, safeFetchHtml, SafeFetchError, isPublicIp, pinnedLookup, type Transport, type Resolver } from '../src/lib/safe-fetch';

const PUBLIC = '93.184.216.34';
const html = (body = '<html><title>Acme</title></html>', extra: Record<string, string> = {}) => ({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8', ...extra }, body: (async function* () { yield Buffer.from(body); })(), destroy: vi.fn() });
const resolveTo = (...addrs: string[]): Resolver => async () => addrs.map(a => ({ address: a, family: a.includes(':') ? 6 : 4 }));
function harness(resolver: Resolver = resolveTo(PUBLIC), handler?: (n: number, url: string) => any) {
  const transport = vi.fn(async (r: any) => (handler ? handler(transport.mock.calls.length, r.url.toString()) : html())) as unknown as Transport & ReturnType<typeof vi.fn>;
  return { transport, resolver: vi.fn(resolver) as unknown as Resolver & ReturnType<typeof vi.fn> };
}
async function rejects(url: string, h = harness(), opts: any = {}) {
  await expect(safeFetchHtml(url, { ...opts, transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
  expect(h.transport).not.toHaveBeenCalled();
}

describe('safeFetchHtml hostile URLs (injected resolver/transport, no network)', () => {
  const literals = [
    'http://169.254.169.254/latest/meta-data/', 'http://127.0.0.1/', 'http://127.1/', 'http://10.1.2.3/', 'http://172.16.0.1/', 'http://172.31.255.255/',
    'http://192.168.1.1/', 'http://0.0.0.0/', 'http://100.64.0.1/', 'http://224.0.0.1/', 'http://255.255.255.255/', 'http://198.18.0.1/',
    'http://[::1]/', 'http://[::]/', 'http://[fc00::1]/', 'http://[fd12:3456::1]/', 'http://[fe80::1]/', 'http://[ff02::1]/',
    'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/', 'http://[::ffff:169.254.169.254]/', 'http://[::ffff:a00:1]/', 'http://[64:ff9b::7f00:1]/', 'http://[2002:7f00:1::]/', 'http://[2001:db8::1]/',
    'http://2130706433/', 'http://017700000001/', 'http://0x7f000001/', 'http://0x7f.0.0.1/', 'http://0177.0.0.1/', 'http://2852039166/',
    'https://\uFF11\uFF12\uFF17.0.0.1/', 'http://localhost/', 'http://foo.localhost/',
  ];
  it.each(literals)('rejects IP-literal/obfuscated target %s', async u => { await rejects(u); });

  it.each(['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/', 'gopher://example.com/', 'data:text/html,hi', 'not a url'])('rejects scheme %s', async u => { await rejects(u); });
  it.each(['https://user:pw@example.com/', 'https://user@example.com/', 'http://example.com@127.0.0.1/', 'https://169.254.169.254@example.com:22/'])('rejects userinfo %s', async u => { await rejects(u); });
  it.each(['http://example.com:22/', 'https://example.com:8080/', 'https://example.com:6379/', 'http://example.com:8443/'])('rejects port %s', async u => { await rejects(u); });
  it('allows explicit default ports', async () => {
    const h = harness();
    await expect(safeFetchHtml('https://example.com:443/', { transport: h.transport, resolver: h.resolver })).resolves.toBeTruthy();
  });

  it('rejects when ANY resolved address is private (mixed public+private)', async () => {
    await rejects('https://mixed.example.com/', harness(resolveTo(PUBLIC, '10.0.0.5')));
    await rejects('https://mixed6.example.com/', harness(resolveTo('2606:4700::1111', 'fe80::1')));
    await rejects('https://mapped.example.com/', harness(resolveTo(PUBLIC, '::ffff:127.0.0.1')));
  });
  it('rejects private-only, empty and failing DNS', async () => {
    await rejects('https://meta.example.com/', harness(resolveTo('169.254.169.254')));
    await rejects('https://empty.example.com/', harness(resolveTo()));
    await rejects('https://boom.example.com/', harness(async () => { throw Object.assign(new Error('ENOTFOUND secret-resolver-detail'), { code: 'ENOTFOUND' }); }));
  });
  it('unicode / punycode tricks resolve through DNS check, never as literals', async () => {
    await rejects('https://xn--80ak6aa92e.example/', harness(resolveTo('127.0.0.1')));
    await rejects('https://\u2460\u2461\u2466.0.0.1/', harness()); // circled digits are canonicalised by URL to 127.0.0.1 and refused
    await rejects('http://127.0.0.1\u3002/', harness()); // ideographic full stop becomes 127.0.0.1.
  });

  it('DNS rebinding: second lookup private; connection uses the first validated address only', async () => {
    let n = 0;
    const h = harness(async () => (n++ === 0 ? [{ address: PUBLIC, family: 4 }] : [{ address: '127.0.0.1', family: 4 }]));
    await safeFetchHtml('https://rebind.example.com/', { transport: h.transport, resolver: h.resolver });
    expect(h.resolver).toHaveBeenCalledTimes(1);
    expect(h.transport.mock.calls[0][0]).toMatchObject({ address: PUBLIC, family: 4 });
  });
  it('pinnedLookup ignores DNS and answers with the pinned address in both callback shapes', () => {
    const l = pinnedLookup(PUBLIC, 4); const a = vi.fn(); const b = vi.fn();
    l('evil.example.com', { all: true }, a); l('evil.example.com', {}, b);
    expect(a).toHaveBeenCalledWith(null, [{ address: PUBLIC, family: 4 }]);
    expect(b).toHaveBeenCalledWith(null, PUBLIC, 4);
  });
});

describe('redirects', () => {
  const redirect = (loc: string) => ({ status: 302, headers: { location: loc }, body: (async function* () {})(), destroy: vi.fn() });
  it('rejects a redirect to a private literal without connecting to it', async () => {
    const h = harness(resolveTo(PUBLIC), () => redirect('http://169.254.169.254/latest/'));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
    expect(h.transport).toHaveBeenCalledTimes(1);
  });
  it('revalidates DNS per hop: redirect to a host resolving private is not connected', async () => {
    const h = harness(async host => (host === 'internal.example.com' ? [{ address: '10.0.0.9', family: 4 }] : [{ address: PUBLIC, family: 4 }]), () => redirect('https://internal.example.com/'));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
    expect(h.transport).toHaveBeenCalledTimes(1);
    expect(h.transport.mock.calls.every(c => c[0].address === PUBLIC)).toBe(true);
  });
  it('rejects chains longer than 3 hops, allows exactly 3', async () => {
    let h = harness(resolveTo(PUBLIC), n => redirect(`https://a.example.com/${n}`));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
    expect(h.transport).toHaveBeenCalledTimes(4);
    h = harness(resolveTo(PUBLIC), n => (n <= 3 ? redirect(`https://a.example.com/${n}`) : html()));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).resolves.toBeTruthy();
  });
  it('refuses https->http downgrade, scheme/userinfo/port changes and missing Location', async () => {
    for (const loc of ['http://b.example.com/', 'file:///etc/passwd', 'https://u:p@b.example.com/', 'https://b.example.com:22/', '']) {
      const h = harness(resolveTo(PUBLIC), () => redirect(loc));
      await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
      expect(h.transport).toHaveBeenCalledTimes(1);
    }
  });
  it('follows a relative redirect to a public host', async () => {
    const h = harness(resolveTo(PUBLIC), n => (n === 1 ? redirect('/about') : html()));
    const r = await safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver });
    expect(r.url).toBe('https://a.example.com/about');
  });
});

describe('limits and content', () => {
  it('aborts an oversize streamed body', async () => {
    const destroy = vi.fn();
    const big = { status: 200, headers: { 'content-type': 'text/html' }, destroy, body: (async function* () { for (let i = 0; i < 100; i++) yield Buffer.alloc(100); })() };
    const h = harness(resolveTo(PUBLIC), () => big);
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver, maxBytes: 1000 })).rejects.toBeInstanceOf(SafeFetchError);
    expect(destroy).toHaveBeenCalled();
  });
  it('rejects oversize declared content-length', async () => {
    const h = harness(resolveTo(PUBLIC), () => html('x', { 'content-length': '99999999' }));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
  });
  it('times out a slow body', async () => {
    const h = harness(resolveTo(PUBLIC), () => ({ status: 200, headers: { 'content-type': 'text/html' }, destroy: vi.fn(), body: (async function* () { yield Buffer.from('<h'); await new Promise(() => {}); })() }));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver, timeoutMs: 50 })).rejects.toMatchObject({ reason: 'timeout' });
  });
  it.each(['application/json', 'application/pdf', 'image/png', 'application/octet-stream', 'text/plain', ''])('rejects content-type %j', async ct => {
    const h = harness(resolveTo(PUBLIC), () => ({ ...html(), headers: { 'content-type': ct } }));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
  });
  it('rejects a response with no content-type header at all; text/html is accepted', async () => {
    const none = harness(resolveTo(PUBLIC), () => ({ ...html(), headers: {} }));
    await expect(safeFetchHtml('https://a.example.com/', { transport: none.transport, resolver: none.resolver })).rejects.toMatchObject({ reason: 'content-type' });
    const ok = harness(resolveTo(PUBLIC), () => ({ ...html(), headers: { 'content-type': 'text/html' } }));
    await expect(safeFetchHtml('https://a.example.com/', { transport: ok.transport, resolver: ok.resolver })).resolves.toBeTruthy();
  });
  it('blocks the whole 2001::/23 range; 2001:db8 stays blocked; public 2001:4860 and 2001:200:: allowed', () => {
    for (const ip of ['2001::1', '2001:1::1', '2001:2::1', '2001:10::1', '2001:1ff:ffff::1', '2001:db8::1']) expect(isPublicIp(ip)).toBe(false);
    for (const ip of ['2001:4860:4860::8888', '2001:200::1']) expect(isPublicIp(ip)).toBe(true);
  });
  it('rejects non-2xx', async () => {
    const h = harness(resolveTo(PUBLIC), () => ({ ...html(), status: 500 }));
    await expect(safeFetchHtml('https://a.example.com/', { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError);
  });
  it('error message is generic: no resolver or socket detail leaks', async () => {
    for (const tr of [async () => { throw new Error('connect ECONNREFUSED 10.0.0.1:443'); }]) {
      const e: any = await safeFetchHtml('https://a.example.com/', { transport: tr as any, resolver: resolveTo(PUBLIC) }).catch(x => x);
      expect(e.message).toBe('Unable to fetch the requested URL');
      expect(JSON.stringify(e)).not.toMatch(/ECONNREFUSED|10\.0\.0\.1/);
    }
    const d: any = await safeFetchHtml('https://a.example.com/', { transport: harness().transport, resolver: async () => { throw new Error('getaddrinfo ENOTFOUND internal-dns-1'); } }).catch(x => x);
    expect(d.message).toBe('Unable to fetch the requested URL');
  });
});

describe('positive', () => {
  it('fetches a normal public https site, pins the address, preserves hostname', async () => {
    const h = harness(resolveTo(PUBLIC, '2606:2800:220:1:248:1893:25c8:1946'));
    const r = await safeFetchHtml('https://www.example.com/contact?x=1', { transport: h.transport, resolver: h.resolver });
    expect(r.html).toContain('Acme');
    const req = h.transport.mock.calls[0][0];
    expect(req.url.hostname).toBe('www.example.com');
    expect(req.address).toBe(PUBLIC);
  });
  it('accepts xhtml and http on 80', async () => {
    const h = harness(resolveTo(PUBLIC), () => ({ ...html(), headers: { 'content-type': 'application/xhtml+xml' } }));
    await expect(safeFetchHtml('http://example.com:80/', { transport: h.transport, resolver: h.resolver })).resolves.toBeTruthy();
  });
  it('classifies public vs non-public addresses', () => {
    for (const ip of ['8.8.8.8', '93.184.216.34', '2606:4700::1111', '::ffff:8.8.8.8']) expect(isPublicIp(ip)).toBe(true);
    for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.5.5', '192.168.0.1', '169.254.1.1', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:10.0.0.1', 'garbage']) expect(isPublicIp(ip)).toBe(false);
  });
});

describe('api/contacts.ts uses the safe module', () => {
  const src = readFileSync(new URL('../api/contacts.ts', import.meta.url), 'utf8');
  it('imports safeFetchHtml and has no bare fetch( of a user URL', () => {
    expect(src).toMatch(/import \{ safeFetchHtml \} from '..\/src\/lib\/safe-fetch\.js'/);
    expect(src).toMatch(/await safeFetchHtml\(targetUrl\)/);
    expect(src.match(/(^|[^.\w])fetch\(/gm)).toBeNull();
  });
});

describe('defaultTransport pins the connection (loopback test server only, no external network)', () => {
  it('connects to the pinned address while keeping the hostname in the Host header', async () => {
    const http = await import('node:http');
    const { defaultTransport } = await import('../src/lib/safe-fetch');
    let seenHost = '';
    const server = http.createServer((q, s) => { seenHost = String(q.headers.host); s.setHeader('content-type', 'text/html'); s.end('<p>ok</p>'); });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as any).port;
    try {
      const res = await defaultTransport({ url: new URL(`http://does-not-resolve.invalid:${port}/`), address: '127.0.0.1', family: 4, headers: {}, signal: new AbortController().signal });
      let body = ''; for await (const c of res.body) body += Buffer.from(c).toString();
      expect(body).toBe('<p>ok</p>');
      expect(seenHost).toBe(`does-not-resolve.invalid:${port}`);
    } finally { server.close(); }
  });
});

describe('safeFetchMedia (WP-SEC-04)', () => {
  const media = (type = 'image/png', extra: Record<string, string> = {}, chunks: Uint8Array[] = [new Uint8Array([1, 2, 3])]) => ({ status: 200, headers: { 'content-type': type, ...extra }, body: (async function* () { for (const c of chunks) yield c; })(), destroy() {} });
  const ok = (h: ReturnType<typeof harness>, url = 'https://cdn.example.com/a') => safeFetchMedia(url, { transport: h.transport, resolver: h.resolver });
  it.each(['image/png', 'image/jpeg; x=y', 'audio/ogg', 'video/mp4', 'application/pdf'])('accepts %s', async t => {
    const h = harness(resolveTo(PUBLIC), () => media(t));
    expect((await ok(h)).body.length).toBe(3);
  });
  it.each(['text/html', 'application/json', 'application/octet-stream', 'text/plain', '', 'application/x-pdf', 'imagex/png'])('rejects content-type %j', async t => {
    const h = harness(resolveTo(PUBLIC), () => media(t));
    await expect(ok(h)).rejects.toMatchObject({ reason: 'content-type' });
  });
  it('enforces the byte cap by header and by stream', async () => {
    await expect(safeFetchMedia('https://cdn.example.com/a', { maxBytes: 10, ...harness(resolveTo(PUBLIC), () => media('image/png', { 'content-length': '11' })) })).rejects.toMatchObject({ reason: 'too-large' });
    await expect(safeFetchMedia('https://cdn.example.com/a', { maxBytes: 10, ...harness(resolveTo(PUBLIC), () => media('image/png', {}, [new Uint8Array(6), new Uint8Array(6)])) })).rejects.toMatchObject({ reason: 'too-large' });
  });
  it('keeps default guards: private literal, private DNS answer, odd port never reach the transport', async () => {
    for (const u of ['http://10.0.0.1/a', 'https://cdn.example.com:8443/a']) { const h = harness(); await expect(safeFetchMedia(u, { transport: h.transport, resolver: h.resolver })).rejects.toBeInstanceOf(SafeFetchError); expect(h.transport).not.toHaveBeenCalled(); }
    const h = harness(resolveTo('10.0.0.5')); await expect(ok(h)).rejects.toBeInstanceOf(SafeFetchError); expect(h.transport).not.toHaveBeenCalled();
  });
  it('internal host exception covers exactly host+port and pins the validated address', async () => {
    const ex = { hostname: 'evo.internal', port: 8080 };
    const h = harness(resolveTo('10.9.9.9'), () => media());
    await expect(safeFetchMedia('http://evo.internal:8080/m', { transport: h.transport, resolver: h.resolver, allowInternalHost: ex })).resolves.toBeTruthy();
    expect((h.transport as any).mock.calls[0][0].address).toBe('10.9.9.9');
    for (const u of ['http://evo.internal:8081/m', 'http://evo2.internal:8080/m', 'http://10.9.9.9:8080/m', 'http://evo.internal/m']) {
      const g = harness(resolveTo('10.9.9.9'), () => media());
      await expect(safeFetchMedia(u, { transport: g.transport, resolver: g.resolver, allowInternalHost: ex })).rejects.toBeInstanceOf(SafeFetchError);
      expect(g.transport).not.toHaveBeenCalled();
    }
  });
  it('a redirect from the exception host to a private target is refused', async () => {
    const h = harness(resolveTo('10.9.9.9'), () => ({ status: 302, headers: { location: 'http://169.254.169.254/' }, body: (async function* () {})(), destroy() {} }));
    await expect(safeFetchMedia('http://evo.internal:8080/m', { transport: h.transport, resolver: h.resolver, allowInternalHost: { hostname: 'evo.internal', port: 8080 } })).rejects.toBeInstanceOf(SafeFetchError);
    expect(h.transport).toHaveBeenCalledTimes(1);
  });
});
