import { NextResponse } from 'next/server';
import { toErrorResponse } from '@/lib/auth/account';
import { CommerceError } from './orders';

/**
 * CommerceError → JSON with its status. 5xx messages are logged, not
 * returned (they can carry database detail).
 */
export function commerceErrorResponse(err: unknown): NextResponse {
  if (err instanceof CommerceError) {
    if (err.status >= 500) {
      console.error('[commerce]', err.message);
      return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: err.status });
    }
    return NextResponse.json({ error: err.message }, { status: err.status });
  }
  return toErrorResponse(err);
}
