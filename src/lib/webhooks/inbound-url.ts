import type { NextRequest } from 'next/server';
import { decrypt } from '@/lib/whatsapp/encryption';

/**
 * Public base URL for links we hand to third parties. Prefer the
 * configured app URL (correct behind proxies/tunnels); fall back to
 * the request origin for local use.
 */
export function publicBaseUrl(request: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  return (configured || request.nextUrl.origin).replace(/\/+$/, '');
}

export function inboundUrl(request: NextRequest, token: string): string {
  return `${publicBaseUrl(request)}/api/hooks/in/${token}`;
}

/** Inbound hook row → API shape: drop the encrypted token, add the URL. */
export function serializeInbound(row: Record<string, unknown>, request: NextRequest) {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { token_encrypted, token_hash, ...rest } = row;
  let url: string | null = null;
  try {
    url = inboundUrl(request, decrypt(String(token_encrypted)));
  } catch {
    url = null;
  }
  return { ...rest, url };
}
