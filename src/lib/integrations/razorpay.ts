// ============================================================
// Tenant Razorpay: a company connects its own Razorpay account to
// send payment links for orders and get them marked paid.
//
// This is separate from Sendly's own subscription billing
// (src/lib/billing/razorpay.ts), which uses the platform's keys.
//
// Credentials live in account_integrations (migration 079):
//   config  = { key_id, mode: 'test' | 'live' }
//   secrets = encrypt(JSON.stringify({ key_secret, webhook_secret }))
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js';
import { decrypt, encrypt } from '@/lib/whatsapp/encryption';

const API = 'https://api.razorpay.com/v1';
const TIMEOUT_MS = 10_000;

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret: string | null;
}

export class RazorpayError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'RazorpayError';
    this.status = status;
  }
}

export function razorpayMode(keyId: string): 'test' | 'live' {
  return keyId.startsWith('rzp_live_') ? 'live' : 'test';
}

export function isRazorpayKeyId(value: unknown): value is string {
  return typeof value === 'string' && /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(value.trim());
}

export function encryptSecrets(keySecret: string, webhookSecret: string | null): string {
  return encrypt(JSON.stringify({ key_secret: keySecret, webhook_secret: webhookSecret }));
}

function authHeader(keyId: string, keySecret: string): string {
  return `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}`;
}

/** Cheap authenticated call to check a key pair works. */
export async function verifyRazorpayKeys(keyId: string, keySecret: string): Promise<boolean> {
  try {
    const res = await fetch(`${API}/payments?count=1`, {
      headers: { Authorization: authHeader(keyId, keySecret) },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Load and decrypt a company's Razorpay credentials, or null. */
export async function loadRazorpay(
  db: SupabaseClient,
  accountId: string
): Promise<RazorpayCredentials | null> {
  const { data } = await db
    .from('account_integrations')
    .select('config, secrets, is_active')
    .eq('account_id', accountId)
    .eq('provider', 'razorpay')
    .maybeSingle();
  if (!data || !data.is_active || !data.secrets) return null;
  try {
    const secrets = JSON.parse(decrypt(String(data.secrets))) as {
      key_secret?: string;
      webhook_secret?: string | null;
    };
    const keyId = (data.config as { key_id?: string } | null)?.key_id;
    if (!keyId || !secrets.key_secret) return null;
    return { keyId, keySecret: secrets.key_secret, webhookSecret: secrets.webhook_secret ?? null };
  } catch (err) {
    console.error('[razorpay] could not read credentials for', accountId, err);
    return null;
  }
}

/** Currencies Razorpay expresses in units with no minor unit. */
const ZERO_DECIMAL = new Set(['JPY', 'KRW', 'VND', 'CLP', 'PYG', 'UGX', 'XAF', 'XOF']);

export function toMinorUnits(amount: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toUpperCase()) ? Math.round(amount) : Math.round(amount * 100);
}

export interface PaymentLinkInput {
  orderId: string;
  accountId: string;
  orderNumber: string;
  amount: number;
  currency: string;
  customerName?: string | null;
  customerPhone?: string | null;
  callbackUrl?: string | null;
}

/** Create a Razorpay payment link for an order. */
export async function createPaymentLink(
  creds: RazorpayCredentials,
  input: PaymentLinkInput
): Promise<{ id: string; url: string }> {
  const amount = toMinorUnits(input.amount, input.currency);
  if (amount < 100 && !ZERO_DECIMAL.has(input.currency.toUpperCase())) {
    throw new RazorpayError('Razorpay needs an amount of at least 1.00');
  }
  const body: Record<string, unknown> = {
    amount,
    currency: input.currency.toUpperCase(),
    description: `Order ${input.orderNumber}`,
    // reference_id must be unique per Razorpay account; add a suffix
    // so a new link can be made after one expires.
    reference_id: `${input.orderId.slice(0, 18)}-${Date.now().toString(36)}`,
    notes: { sendly_order_id: input.orderId, sendly_account_id: input.accountId },
    notify: { sms: false, email: false },
    reminder_enable: false,
  };
  const customer: Record<string, string> = {};
  if (input.customerName) customer.name = input.customerName.slice(0, 100);
  if (input.customerPhone) customer.contact = input.customerPhone;
  if (Object.keys(customer).length) body.customer = customer;
  if (input.callbackUrl) {
    body.callback_url = input.callbackUrl;
    body.callback_method = 'get';
  }

  let res: Response;
  try {
    res = await fetch(`${API}/payment_links`, {
      method: 'POST',
      headers: {
        Authorization: authHeader(creds.keyId, creds.keySecret),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new RazorpayError('Could not reach Razorpay. Try again.', 502);
  }
  const json = (await res.json().catch(() => null)) as
    | { id?: string; short_url?: string; error?: { description?: string } }
    | null;
  if (!res.ok || !json?.id || !json.short_url) {
    if (res.status === 401) throw new RazorpayError('Razorpay rejected the API keys. Reconnect Razorpay.', 400);
    throw new RazorpayError(json?.error?.description ?? 'Razorpay could not create the link', 400);
  }
  return { id: json.id, url: json.short_url };
}
