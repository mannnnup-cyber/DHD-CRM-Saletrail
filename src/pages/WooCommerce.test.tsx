// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ user: { id: 'owner-1', role: 'owner' }, token: 'synthetic' }));
vi.mock('../context/AppContext', () => ({ useApp: () => ({ user: m.user, addDeal: vi.fn(), addLead: vi.fn() }) }));
vi.mock('../lib/auth', () => ({ authHeaders: () => ({ Authorization: `Bearer ${m.token}` }) }));
import WooCommerce from './WooCommerce';
let root: Root, container: HTMLDivElement;
const flush = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  m.user = { id: 'owner-1', role: 'owner' }; m.token = 'synthetic';
  localStorage.setItem('wc_orders', JSON.stringify([{ customerName: 'private-legacy-customer' }]));
  vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, json: async () => ({ configured: false }) })));
  container = document.createElement('div'); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); localStorage.clear(); vi.unstubAllGlobals(); });
it('uses authenticated reads and discards the private legacy cache', async () => {
  await act(async () => root.render(<WooCommerce />)); await flush();
  expect(new Headers(vi.mocked(fetch).mock.calls[0][1]?.headers).get('Authorization')).toBe('Bearer synthetic');
  expect(localStorage.getItem('wc_orders')).toBeNull();
  expect(container.textContent).not.toContain('private-legacy-customer');
});
it('does not mount privileged effects for sales reps', async () => {
  m.user = { id: 'rep-1', role: 'sales_rep' };
  await act(async () => root.render(<WooCommerce />)); await flush();
  expect(fetch).not.toHaveBeenCalled(); expect(container.textContent).toContain('requires an active owner or manager');
  expect(localStorage.getItem('wc_orders')).toBeNull();
});
it('hides private workspace on authorization failure', async () => {
  vi.mocked(fetch).mockResolvedValue({ status: 403, json: async () => ({ configured: true, storeUrl: 'private-store' }) } as any);
  await act(async () => root.render(<WooCommerce />)); await flush();
  expect(container.textContent).toContain('requires an active owner or manager');
  expect(container.textContent).not.toContain('private-store');
});
it('late old-actor responses cannot repopulate a downgraded workspace', async () => {
  let resolve: any;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  await act(async () => root.render(<WooCommerce />)); await flush();
  m.user = { id: 'rep-1', role: 'sales_rep' };
  await act(async () => root.render(<WooCommerce />));
  resolve({ status: 200, json: async () => ({ configured: true, storeUrl: 'private-old-store' }) }); await flush();
  expect(container.textContent).not.toContain('private-old-store'); expect(fetch).toHaveBeenCalledTimes(1);
});
it('new privileged actors receive a remounted workspace and current token', async () => {
  await act(async () => root.render(<WooCommerce />)); await flush();
  m.user = { id: 'manager-2', role: 'manager' }; m.token = 'new-session';
  await act(async () => root.render(<WooCommerce />)); await flush();
  expect(new Headers(vi.mocked(fetch).mock.calls.at(-1)?.[1]?.headers).get('Authorization')).toBe('Bearer new-session');
  expect(fetch).toHaveBeenCalledTimes(2);
});
it('falls back to orders saved in the CRM when the live store feed is blocked', async () => {
  const saved = { id: 'wc_47340', orderId: 47340, orderNumber: '47340', status: 'pending', pipelineStage: 'New Lead', customerName: 'Saved Customer', customerEmail: '', customerPhone: '', company: '', address: '', total: 100, currency: 'JMD', lineItems: [], dateCreated: '2026-12-07T21:53:56+00:00', paymentMethod: '', notes: '' };
  vi.mocked(fetch).mockImplementation((async (url: string) => {
    if (url.includes('action=configured')) return { status: 200, json: async () => ({ configured: true, storeUrl: 'https://store.example' }) };
    if (url.includes('action=savedOrders')) return { status: 200, json: async () => ({ success: true, source: 'crm', total: 1, pages: 1, orders: [saved] }) };
    if (url.includes('action=orders')) return { status: 502, json: async () => ({ success: false, error: 'Blocked by Cloudflare', hint: 'ask host' }) };
    return { status: 200, json: async () => ({}) };
  }) as any);
  await act(async () => root.render(<WooCommerce />)); await flush();
  expect(container.textContent).toContain('Blocked by Cloudflare');
  expect(container.textContent).toContain('Saved Customer');
  expect(container.textContent).toContain('orders saved in the CRM');
});
it('does not replace a loaded live list with saved orders when a later refresh fails', async () => {
  const live = { id: 'wc_1', orderId: 1, orderNumber: '1', status: 'pending', pipelineStage: 'New Lead', customerName: 'Live Customer', customerEmail: '', customerPhone: '', company: '', address: '', total: 1, currency: 'JMD', lineItems: [], dateCreated: '2026-12-07T21:53:56+00:00', paymentMethod: '', notes: '' };
  let liveCalls = 0;
  vi.mocked(fetch).mockImplementation((async (url: string) => {
    if (url.includes('action=configured')) return { status: 200, json: async () => ({ configured: true }) };
    if (url.includes('action=savedOrders')) return { status: 200, json: async () => ({ success: true, total: 1, pages: 1, orders: [{ ...live, customerName: 'Saved Customer' }] }) };
    if (url.includes('action=orders')) { liveCalls++; return liveCalls === 1 ? { status: 200, json: async () => ({ success: true, total: 1, pages: 1, orders: [live] }) } : { status: 502, json: async () => ({ success: false, error: 'Blocked' }) }; }
    return { status: 200, json: async () => ({}) };
  }) as any);
  await act(async () => root.render(<WooCommerce />)); await flush();
  expect(container.textContent).toContain('Live Customer');
  const refresh = Array.from(container.querySelectorAll('button')).find(b => /sync/i.test(b.textContent || ''))!;
  await act(async () => { refresh.click(); }); await flush();
  expect(container.textContent).toContain('Live Customer'); expect(container.textContent).not.toContain('Saved Customer');
});
