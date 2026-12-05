// ============================================================
// GET /api/health
//
// Public liveness probe — returns 200 when the application is
// running. Used by Coolify health checks, uptime monitors,
// and load balancers.
//
// GET /api/health?detailed=1  (requires HEALTH_SECRET header)
// Returns platform-wide counters via the platform_health_summary()
// PostgreSQL function. Keep the token secret — the response
// contains row counts that could leak scale information.
// ============================================================

import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/service'

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const detailed = request.nextUrl.searchParams.get('detailed') === '1'

  // Simple liveness response — no DB needed
  if (!detailed) {
    return NextResponse.json(
      { status: 'ok', timestamp: new Date().toISOString() },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    )
  }

  // Detailed response — gate with HEALTH_SECRET header
  const secret = process.env.HEALTH_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'Detailed health not configured' }, { status: 503 })
  }
  if (request.headers.get('x-health-secret') !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const db = createServiceClient()
    const { data, error } = await db.rpc('platform_health_summary')

    if (error) {
      return NextResponse.json(
        { status: 'degraded', error: error.message },
        { status: 503, headers: { 'Cache-Control': 'no-store' } }
      )
    }

    return NextResponse.json(
      { status: 'ok', ...data },
      { status: 200, headers: { 'Cache-Control': 'no-store' } }
    )
  } catch (err) {
    return NextResponse.json(
      {
        status: 'degraded',
        error: err instanceof Error ? err.message : 'Unknown error',
      },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}
