'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import {
  BarChart3,
  Building2,
  CreditCard,
  FileText,
  Flag,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Shield,
} from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'

const NAV = [
  { href: '/admin',         label: 'Dashboard',    icon: LayoutDashboard },
  { href: '/admin/tenants', label: 'Tenants',     icon: Building2 },
  { href: '/admin/plans',   label: 'Plans',       icon: CreditCard },
  { href: '/admin/billing', label: 'Billing',     icon: BarChart3 },
  { href: '/admin/support', label: 'Support',     icon: LifeBuoy },
  { href: '/admin/audit',   label: 'Audit Log',   icon: FileText },
  { href: '/admin/flags',   label: 'Feature Flags', icon: Flag },
]

export function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()
  const router = useRouter()
  const supabase = createClient()

  async function handleSignOut() {
    await supabase.auth.signOut()
    router.push('/admin/login')
  }

  return (
    <div className="flex h-screen bg-zinc-950 text-zinc-100 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-56 shrink-0 flex flex-col border-r border-zinc-800 bg-zinc-900">
        {/* Logo */}
        <div className="flex items-center gap-2.5 px-4 py-5 border-b border-zinc-800">
          <div className="flex size-8 items-center justify-center rounded-lg bg-primary text-white font-bold text-sm">
            S
          </div>
          <div className="leading-tight">
            <p className="text-sm font-semibold text-zinc-100">Sendly</p>
            <p className="text-[10px] text-zinc-500 uppercase tracking-wider">Super Admin</p>
          </div>
        </div>

        {/* Nav */}
        <nav className="flex-1 px-2 py-3 space-y-0.5 overflow-y-auto">
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = href === '/admin'
              ? pathname === '/admin'
              : pathname.startsWith(href)
            return (
              <Link
                key={href}
                href={href}
                className={cn(
                  'flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors',
                  active
                    ? 'bg-primary/15 text-primary'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                )}
              >
                <Icon className="size-4 shrink-0" />
                {label}
              </Link>
            )
          })}
        </nav>

        {/* Sign out */}
        <div className="p-3 border-t border-zinc-800">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleSignOut}
            className="w-full justify-start gap-2 text-zinc-500 hover:text-zinc-100 hover:bg-zinc-800"
          >
            <LogOut className="size-4" />
            Sign out
          </Button>
        </div>
      </aside>

      {/* Main */}
      <main className="flex-1 overflow-y-auto">
        {/* Top bar */}
        <header className="sticky top-0 z-10 flex items-center gap-2 px-6 py-3 border-b border-zinc-800 bg-zinc-950/80 backdrop-blur">
          <Shield className="size-4 text-primary" />
          <span className="text-xs text-zinc-500">Super Admin Console</span>
        </header>

        <div className="p-6">
          {children}
        </div>
      </main>
    </div>
  )
}
