import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value, options }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({ request })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  const { data: { user } } = await supabase.auth.getUser()

  // getUser() transparently refreshes an expired access token, which
  // ROTATES the refresh token and writes the new cookies onto
  // `supabaseResponse` via setAll() above. Any response we return in
  // place of `supabaseResponse` (every redirect / JSON branch below)
  // is a fresh object that does NOT carry those Set-Cookie headers, so
  // the rotated token never reaches the browser. The next request then
  // replays the old, now-consumed refresh token, the refresh fails, and
  // the session wedges — the user gets a broken reload after idling and
  // can only recover by manually clearing cookies (issue #288). Copy the
  // refreshed cookies onto whatever response we hand back to fix that.
  const withRefreshedCookies = <T extends NextResponse>(response: T): T => {
    supabaseResponse.cookies.getAll().forEach((cookie) => {
      response.cookies.set(cookie)
    })
    return response
  }

  const { pathname } = request.nextUrl

  // ──────────────────────────────────────────────────────────────
  // SUPER ADMIN ROUTES  (/admin/*)
  //
  // These are entirely separate from the tenant dashboard.  We
  // never reuse tenant roles here — the check hits the
  // `super_admins` table via the service role key so the anon
  // client's RLS cannot interfere.
  //
  // Guard order:
  //   1. Not signed in         → redirect to /admin/login
  //   2. Signed in but not SA  → 403 JSON (never leak the admin UI)
  //   3. /admin/login while SA → redirect to /admin
  // ──────────────────────────────────────────────────────────────
  if (pathname.startsWith('/admin')) {
    // /admin/login is the only public admin page
    if (pathname === '/admin/login') {
      if (!user) return supabaseResponse  // let it render
      // Already signed in — check if they're a super admin and
      // redirect to the dashboard if so
      const isAdmin = await checkSuperAdmin(user.id)
      if (isAdmin) {
        const url = request.nextUrl.clone()
        url.pathname = '/admin'
        return withRefreshedCookies(NextResponse.redirect(url))
      }
      // Signed in but not a super admin — let /admin/login render
      // so they see the "not authorised" state rather than a blank 403
      return supabaseResponse
    }

    // All other /admin/* pages require a super admin session
    if (!user) {
      const url = request.nextUrl.clone()
      url.pathname = '/admin/login'
      url.search = ''
      return withRefreshedCookies(NextResponse.redirect(url))
    }

    const isAdmin = await checkSuperAdmin(user.id)
    if (!isAdmin) {
      return withRefreshedCookies(
        NextResponse.json(
          { error: 'Forbidden', message: 'Super admin access required.' },
          { status: 403 }
        )
      )
    }

    return supabaseResponse
  }

  // ──────────────────────────────────────────────────────────────
  // TENANT AUTH PAGES
  // Redirect to dashboard if already logged in.
  // Exception: invite token in the query string → /join/<token>
  // ──────────────────────────────────────────────────────────────
  if (user && (
    pathname === '/login' ||
    pathname === '/signup' ||
    pathname === '/forgot-password'
  )) {
    const url = request.nextUrl.clone()
    const inviteToken = request.nextUrl.searchParams.get('invite')
    if (
      inviteToken &&
      (pathname === '/login' || pathname === '/signup')
    ) {
      url.pathname = `/join/${encodeURIComponent(inviteToken)}`
      url.search = ''
    } else {
      url.pathname = '/dashboard'
      url.search = ''
    }
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // ──────────────────────────────────────────────────────────────
  // PROTECTED TENANT PAGES
  // Every top-level route under src/app/(dashboard)/ belongs here —
  // middleware.test.ts reads that directory and fails on a missing one.
  // ──────────────────────────────────────────────────────────────
  const protectedPaths = [
    '/dashboard',
    '/inbox',
    '/contacts',
    '/pipelines',
    '/broadcasts',
    '/automations',
    '/flows',
    '/agents',
    '/notifications',
    '/settings',
    '/companies',
    '/products',
    '/tickets',
    '/orders',
    '/bookings',
    '/integrations',
  ]
  if (!user && protectedPaths.some(p => pathname.startsWith(p))) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return withRefreshedCookies(NextResponse.redirect(url))
  }

  // API routes that need auth (not webhooks)
  if (
    !user &&
    pathname.startsWith('/api/whatsapp/') &&
    !pathname.includes('/webhook') &&
    // Cron endpoints check their own x-cron-secret; schedulers have no session.
    !pathname.endsWith('/cron')
  ) {
    return withRefreshedCookies(
      NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    )
  }

  return supabaseResponse
}

// ──────────────────────────────────────────────────────────────
// checkSuperAdmin
//
// Looks up the super_admins table using the service role key so
// the check bypasses RLS (the anon role cannot see that table).
// Returns true iff the user_id has a row there.
//
// This runs in middleware on every /admin/* request so it must be
// fast.  Supabase keeps persistent connections, so the round-trip
// is typically <5 ms.  A missing SUPABASE_SERVICE_ROLE_KEY means
// no one can access /admin — fail closed is the right default.
// ──────────────────────────────────────────────────────────────
async function checkSuperAdmin(userId: string): Promise<boolean> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  const url        = process.env.NEXT_PUBLIC_SUPABASE_URL
  if (!serviceKey || !url) return false

  try {
    const res = await fetch(
      `${url}/rest/v1/super_admins?user_id=eq.${userId}&select=id&limit=1`,
      {
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        // Don't cache — this is a security check
        cache: 'no-store',
      }
    )
    if (!res.ok) return false
    const rows = await res.json() as unknown[]
    return rows.length > 0
  } catch {
    return false
  }
}

export const config = {
  matcher: [
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}
