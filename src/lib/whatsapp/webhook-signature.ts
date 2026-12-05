import crypto from 'node:crypto'

/**
 * Verify the HMAC-SHA256 signature Meta attaches to webhook POSTs.
 *
 * Meta signs the raw request body with your App Secret and sends the
 * result in the `x-hub-signature-256: sha256=<hex>` header. Without
 * verification, anyone who knows our webhook URL can POST fabricated
 * status updates and drift broadcast counts arbitrarily.
 *
 * Reference:
 *   https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verify-payloads
 *
 * Contract:
 *   `META_APP_SECRET` is **required** at the global level unless every
 *   tenant has their own per-tenant app_secret stored in whatsapp_config.
 *   If neither is configured, we fail closed — every request is rejected.
 *
 *   It may hold **several** secrets separated by commas (issue #500).
 *   Each Meta App signs with its own secret, so one deployment that
 *   receives webhooks from WABAs living under different Meta Apps needs
 *   to accept any of them. A request is valid when its signature
 *   matches ANY configured secret; each candidate is compared in
 *   constant time. See docs/multi-waba.md.
 *
 *   Per-tenant secrets (migration 067): when a tenant has their own
 *   Meta App Secret stored in whatsapp_config.app_secret, it is
 *   combined with the global secrets list so that signature verification
 *   works for single-app and multi-app deployments alike.
 */

/**
 * Split `META_APP_SECRET` into its candidate secrets: comma-separated,
 * whitespace trimmed, empties dropped. Exported for tests and for
 * anything else that wants to know how many apps are configured.
 */
export function parseAppSecrets(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

function signatureMatches(rawBody: string, signatureHeader: string, secret: string): boolean {
  const expected =
    'sha256=' +
    crypto.createHmac('sha256', secret).update(rawBody).digest('hex')

  const a = Buffer.from(signatureHeader)
  const b = Buffer.from(expected)
  // Bail if lengths differ — timingSafeEqual throws otherwise.
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

/**
 * Verify signature against a combined list of secrets.
 *
 * @param rawBody        Raw request body bytes (must be pre-read before parsing).
 * @param signatureHeader  Value of the `x-hub-signature-256` header.
 * @param tenantSecret   Optional per-tenant app_secret (decrypted from whatsapp_config).
 *                       When provided, it is prepended to the global secrets list so
 *                       tenant-specific Meta Apps work without requiring their secret in
 *                       the global META_APP_SECRET env var.
 */
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | null,
  tenantSecret?: string | null,
): boolean {
  const globalSecrets = parseAppSecrets(process.env.META_APP_SECRET)
  // Per-tenant secret is checked first; global env secrets are the fallback.
  const secrets: string[] = [
    ...(tenantSecret ? [tenantSecret] : []),
    ...globalSecrets,
  ]

  if (secrets.length === 0) {
    console.error(
      '[webhook] No app secrets configured — rejecting request. ' +
        'Set META_APP_SECRET (global) or configure the App Secret in ' +
        'WhatsApp settings (per-tenant) to enable signature verification.',
    )
    return false
  }

  if (!signatureHeader) return false
  if (!signatureHeader.startsWith('sha256=')) return false

  // Deliberately no early return inside the loop's compare: every
  // candidate is checked with timingSafeEqual, and the loop cost is
  // proportional to the number of configured apps (public knowledge
  // from the operator's point of view), not to the secret contents.
  let ok = false
  for (const secret of secrets) {
    if (signatureMatches(rawBody, signatureHeader, secret)) ok = true
  }
  return ok
}

export function verifyTokenMatches(stored: string, presented: string): boolean {
  const a = crypto.createHash('sha256').update(stored).digest()
  const b = crypto.createHash('sha256').update(presented).digest()
  return crypto.timingSafeEqual(a, b)
}
