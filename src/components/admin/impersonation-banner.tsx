'use client'

import { useEffect, useState } from 'react'
import { Shield, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'

interface ImpersonationState {
  org_id: string
  org_name: string
  admin_id: string
  started_at: string
}

/**
 * Reads the sendly_admin_impersonating cookie (server-set, httpOnly)
 * via a small API route so it's readable client-side without XSS exposure.
 *
 * Shows a persistent top banner when active, with a "Return to Admin" button.
 */
export function ImpersonationBanner() {
  const [state, setState] = useState<ImpersonationState | null>(null)
  const [stopping, setStopping] = useState(false)
  const router = useRouter()

  useEffect(() => {
    // Poll the cookie state via a lightweight API endpoint
    fetch('/api/admin/impersonate/state')
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data?.active) setState(data.state) })
      .catch(() => {})
  }, [])

  if (!state) return null

  async function stopImpersonation() {
    setStopping(true)
    const res = await fetch('/api/admin/impersonate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'stop' }),
    })
    if (res.ok) {
      toast.success('Returned to admin console')
      router.push('/admin')
    } else {
      toast.error('Failed to stop impersonation')
      setStopping(false)
    }
  }

  return (
    <div className="sticky top-0 z-50 flex items-center justify-between gap-3 bg-amber-500 px-4 py-2 text-amber-950">
      <div className="flex items-center gap-2 text-sm font-medium">
        <Shield className="size-4 shrink-0" />
        <span>
          Super Admin view — viewing <strong>{state.org_name}</strong>
        </span>
      </div>
      <Button
        size="sm"
        variant="ghost"
        onClick={stopImpersonation}
        disabled={stopping}
        className="h-7 gap-1.5 text-amber-950 hover:bg-amber-600/20 text-xs font-semibold"
      >
        <X className="size-3.5" />
        Return to Admin
      </Button>
    </div>
  )
}
