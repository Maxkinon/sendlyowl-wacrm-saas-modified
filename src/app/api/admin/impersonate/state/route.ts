// GET /api/admin/impersonate/state
// Returns the current impersonation cookie state so the client
// banner component can read it without direct cookie access.
import { NextResponse } from 'next/server'
import { cookies } from 'next/headers'
import { IMPERSONATION_COOKIE } from '../route'

export async function GET() {
  const jar = await cookies()
  const raw = jar.get(IMPERSONATION_COOKIE)?.value

  if (!raw) {
    return NextResponse.json({ active: false })
  }

  try {
    const state = JSON.parse(raw)
    return NextResponse.json({ active: true, state })
  } catch {
    return NextResponse.json({ active: false })
  }
}
