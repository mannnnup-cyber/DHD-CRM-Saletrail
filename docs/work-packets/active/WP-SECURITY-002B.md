# Webhook and Cron Hardening Work Packet (WP-SECURITY-002B)

Status: Ready for local application.
Branch: fix/security-002-webhook-cron-hardening.
Applies to: api/crm.ts and api/whatsapp.ts.

## Why this is a work packet, not a direct commit

The GitHub API only supports whole-file replacement. api/crm.ts (about 60 KB)
and api/whatsapp.ts (about 132 KB) are monoliths that cannot be safely
rewritten from a remote session; a single dropped byte corrupts production
code. The shared security module is already committed on the branch:

- src/lib/webhook-security.ts with safeEqual, bearerToken, verifyWooSignature,
  verifyWhatsAppWebhook and verifyCron helpers (timing-safe, fail-closed).
- src/lib/webhook-security.test.ts with full unit coverage.
- api/woocommerce-webhook.ts already hardened (fail-closed).
- .env.example documents WC_WEBHOOK_SECRET, WHATSAPP_WEBHOOK_SECRET and
  CRON_SECRET.

Per AGENTS.md, run gitnexus impact analysis on the handler symbol in
api/crm.ts and api/whatsapp.ts before applying, and report the blast radius.
Both edits below are additive early-return gates; downstream behavior is
unchanged once the corresponding secret is set correctly.

## Hunk 1: api/crm.ts automation cron header fix (SECURITY.md Step 14)

Location: inside the default handler, the block where target equals
automation and action equals run.

Replace the existing secret check block:

    const secret = (req.headers['x-cron-secret'] as string) || (req.query.secret as string);
    const configured = process.env.CRON_SECRET;
    if (configured && secret !== configured) return res.status(401).json({ error: 'Unauthorized' });
    return runAutomation(req, res);

With:

    const gate = verifyCron({
      headers: req.headers as Record<string, unknown>,
      querySecret: req.query.secret,
      configuredSecret: process.env.CRON_SECRET || '',
      mode: 'strict',
    });
    if (!gate.ok) return res.status(401).json({ error: 'Unauthorized' });
    return runAutomation(req, res);

Also add this static import near the other imports at the top of api/crm.ts:

    import { verifyCron } from '../src/lib/webhook-security.js';

Behavior notes: Vercel cron sends Authorization Bearer with the CRON_SECRET
value; the legacy X-Cron-Secret header and the secret query parameter remain
valid for owner-triggered runs. Strict mode means that without CRON_SECRET
configured the endpoint refuses to run, so the automation engine stays dark
until the owner sets the secret in Vercel.

## Hunk 2: api/whatsapp.ts webhook signature gate

Location: inside the default handler, the inbound provider webhook path
where the method is POST and there is no action query parameter, immediately
after the line that reads the body.

Insert:

    if (!verifyWhatsAppWebhook({
      secret: process.env.WHATSAPP_WEBHOOK_SECRET || '',
      headers: req.headers as Record<string, unknown>,
      querySecret: req.query.secret,
    })) {
      return res.status(401).json({ error: 'Invalid signature' });
    }

Also add this static import near the other imports at the top of
api/whatsapp.ts:

    import { verifyWhatsAppWebhook } from '../src/lib/webhook-security.js';

Deploy-order constraint: set WHATSAPP_WEBHOOK_SECRET in Vercel AND configure
the same token in the Evolution API instance webhook security settings
(dhd-crm-wa) or in the Green API webhook token field BEFORE merging this
hunk, otherwise inbound WhatsApp messages will be rejected with 401 until
the provider is configured.

## Acceptance criteria

1. npm run type-check passes.
2. npm test passes, including the new src/lib/webhook-security.test.ts.
3. Cron probe: a GET to the automation run endpoint without Authorization
   returns 401; with Authorization Bearer and the CRON_SECRET value it
   returns 200 and automation_runs gains a row.
4. WhatsApp probe: a POST to the whatsapp endpoint without the secret
   returns 401; with a matching X-Webhook-Secret it returns 200 and the
   message lands in whatsapp_messages.
5. WooCommerce probe: a POST to the woocommerce-webhook endpoint without
   the signature header returns 401 when WC_WEBHOOK_SECRET is set, or 503
   when it is unset.

## Secrets required in Vercel (owner action, never committed)

| Env var | Purpose |
|---|---|
| CRON_SECRET | Vercel cron Bearer token for the automation run endpoint |
| WHATSAPP_WEBHOOK_SECRET | Shared secret for the Evolution or Green webhook |
| WC_WEBHOOK_SECRET | WooCommerce webhook delivery secret, also set in the WooCommerce admin |
