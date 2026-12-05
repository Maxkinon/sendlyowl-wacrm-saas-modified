'use client';

// ============================================================
// BillingPanel — settings tab for subscription management.
//
// Layout:
//   • Current plan card (name, price, status, renewal date)
//   • Usage bars (messages, AI replies, contacts, companies)
//   • Plan upgrade/downgrade grid with Razorpay / Stripe checkout
//   • Invoice history table (last 12)
//   • Cancel subscription link
// ============================================================

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import {
  AlertCircle,
  ArrowUpRight,
  BadgeCheck,
  Building2,
  CheckCircle2,
  CreditCard,
  Loader2,
  MessageSquare,
  RefreshCw,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { format, parseISO } from 'date-fns';

import { useBilling } from '@/hooks/use-billing';
import type { Plan } from '@/types';
import { UsageBar } from '@/components/billing/usage-bar';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { cn } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Plans come from the database (GET /api/billing), so prices and limits
// edited in the super admin console show up here. Prices are minor units
// (paise / cents); -1 means custom price or unlimited.
// ---------------------------------------------------------------------------

/** The plan highlighted as "Popular" on the grid. */
const POPULAR_PLAN_ID = 'growth';

function countLabel(n: number, one: string, many: string, suffix = ''): string {
  if (n < 0) return `Unlimited ${many}${suffix}`;
  return `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}${suffix}`;
}

/** Feature bullets derived from a plan's limits. */
function planFeatures(p: Plan): string[] {
  return [
    countLabel(p.max_companies, 'company', 'companies'),
    countLabel(p.max_seats, 'seat', 'seats'),
    countLabel(p.max_messages, 'message', 'messages', '/mo'),
    countLabel(p.max_ai_replies, 'AI reply', 'AI replies', '/mo'),
    countLabel(p.max_contacts, 'contact', 'contacts'),
    countLabel(p.max_products, 'product', 'products'),
  ];
}

/** Map an organization's status onto the badge statuses used here. */
function orgStatusToBadge(status: string | undefined): string {
  switch (status) {
    case 'trial':     return 'trialing';
    case 'active':    return 'active';
    case 'past_due':  return 'past_due';
    case 'cancelled': return 'cancelled';
    case 'suspended': return 'past_due';
    default:          return 'free';
  }
}

function fmtCurrency(amount: number, currency: 'INR' | 'USD'): string {
  if (amount < 0) return 'Custom';
  if (amount === 0) return 'Free';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency,
    maximumFractionDigits: 0,
  }).format(amount / 100);
}

function fmtLimit(n: number) {
  return n < 0 ? '∞' : n.toLocaleString('en-IN');
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  try {
    return format(parseISO(iso), 'dd MMM yyyy');
  } catch {
    return iso;
  }
}

function statusBadge(status: string) {
  const map: Record<string, { label: string; cls: string }> = {
    active:    { label: 'Active',    cls: 'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-400' },
    trialing:  { label: 'Trial',     cls: 'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-400' },
    past_due:  { label: 'Past due',  cls: 'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-400' },
    cancelled: { label: 'Cancelled', cls: 'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-400' },
    free:      { label: 'Free',      cls: 'bg-muted text-muted-foreground' },
  };
  const cfg = map[status] ?? { label: status, cls: 'bg-muted text-muted-foreground' };
  return (
    <span className={cn('inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium', cfg.cls)}>
      {cfg.label}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Razorpay checkout helper (opens the hosted modal in-page)
// ---------------------------------------------------------------------------
declare global {
  interface Window {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Razorpay?: new (options: Record<string, unknown>) => { open(): void };
  }
}

function loadRazorpayScript(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.Razorpay) { resolve(); return; }
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Failed to load Razorpay checkout script.'));
    document.head.appendChild(s);
  });
}

// ---------------------------------------------------------------------------
// GatewayPicker dialog
// ---------------------------------------------------------------------------
function GatewayPickerDialog({
  plan,
  onClose,
  onPick,
}: {
  plan: Plan;
  onClose: () => void;
  onPick: (gateway: 'razorpay' | 'stripe') => void;
}) {
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Upgrade to {plan.name}</DialogTitle>
          <DialogDescription>
            Choose your payment method and currency.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 py-2">
          <button
            onClick={() => onPick('razorpay')}
            className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm transition-colors hover:border-primary hover:bg-primary/5"
          >
            <span className="text-2xl">🇮🇳</span>
            <span className="font-semibold">Razorpay</span>
            <span className="text-muted-foreground">{fmtCurrency(plan.price_inr, 'INR')} / mo</span>
          </button>

          <button
            onClick={() => onPick('stripe')}
            className="flex flex-col items-center gap-2 rounded-lg border border-border p-4 text-sm transition-colors hover:border-primary hover:bg-primary/5"
          >
            <span className="text-2xl">💳</span>
            <span className="font-semibold">Stripe</span>
            <span className="text-muted-foreground">{fmtCurrency(plan.price_usd, 'USD')} / mo</span>
          </button>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// CancelDialog
// ---------------------------------------------------------------------------
function CancelDialog({
  onClose,
  onConfirm,
  loading,
}: {
  onClose: () => void;
  onConfirm: () => void;
  loading: boolean;
}) {
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="text-destructive flex items-center gap-2">
            <X className="h-5 w-5" /> Cancel subscription
          </DialogTitle>
          <DialogDescription>
            Your plan will remain active until the end of the current billing
            period. After that, the organization will revert to the free tier
            and features above its limits will become read-only.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={loading}>Keep plan</Button>
          <Button variant="destructive" onClick={onConfirm} disabled={loading}>
            {loading && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Yes, cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
export function BillingPanel() {
  const t = useTranslations('Settings');
  const {
    subscription, invoices, usage, organization, plans,
    loading, error, reload, checkout, checkingOut,
  } = useBilling();

  const [pickingPlan, setPickingPlan]       = useState<Plan | null>(null);
  const [checkoutError, setCheckoutError]   = useState<string | null>(null);
  const [showCancel, setShowCancel]         = useState(false);
  const [cancelling, setCancelling]         = useState(false);
  const [cancelError, setCancelError]       = useState<string | null>(null);

  // ── Checkout ────────────────────────────────────────────────────────────
  async function handleGatewayPick(gateway: 'razorpay' | 'stripe') {
    if (!pickingPlan) return;
    setCheckoutError(null);
    setPickingPlan(null);

    try {
      const result = await checkout(pickingPlan.id, gateway);

      if (gateway === 'stripe') {
        const url = result.session_url as string | undefined;
        if (url) window.location.href = url;
        return;
      }

      // Razorpay: load script then open modal
      await loadRazorpayScript();
      if (!window.Razorpay) throw new Error('Razorpay script did not load.');

      const rz = new window.Razorpay({
        key:             result.key_id,
        subscription_id: result.subscription_id,
        name:            'Sendly',
        description:     `${pickingPlan.name} plan`,
        handler: () => { reload(); },
        modal: { ondismiss: () => {} },
      });
      rz.open();
    } catch (e) {
      setCheckoutError(e instanceof Error ? e.message : 'Checkout failed.');
    }
  }

  // ── Cancel ───────────────────────────────────────────────────────────────
  async function handleCancel() {
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await fetch('/api/billing/cancel', { method: 'POST' });
      const json = await res.json() as { error?: string };
      if (!res.ok) throw new Error(json.error ?? 'Cancel failed.');
      setShowCancel(false);
      reload();
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : 'Cancel failed.');
    } finally {
      setCancelling(false);
    }
  }

  // ── Loading / error ───────────────────────────────────────────────────────
  if (loading) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-sm text-destructive">
        <p className="flex items-center gap-2 font-medium">
          <AlertCircle className="h-4 w-4" />
          Failed to load billing data
        </p>
        <p className="mt-1 text-muted-foreground">{error}</p>
        <Button variant="outline" size="sm" className="mt-3" onClick={reload}>
          <RefreshCw className="mr-2 h-3.5 w-3.5" /> Retry
        </Button>
      </div>
    );
  }

  // A paid gateway subscription wins. Without one, the tenant is on the
  // plan stored on their organization (Starter trial from signup, or a
  // plan a super admin assigned).
  const plan: Plan | null =
    subscription?.plans ??
    plans.find((p) => p.id === organization?.plan_id) ??
    null;
  const subStatus = subscription?.status ?? orgStatusToBadge(organization?.status);
  const isActive  = subStatus === 'active' || subStatus === 'trialing';
  const periodNote = subscription?.current_period_end
    ? `Renews ${fmtDate(subscription.current_period_end)}`
    : organization?.status === 'trial' && organization.trial_ends_at
      ? `Trial ends ${fmtDate(organization.trial_ends_at)}`
      : 'No active subscription';

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="space-y-8">

      {/* ── Current plan card ──────────────────────────────────────────── */}
      <Card>
        <CardHeader className="flex flex-row items-start justify-between space-y-0 pb-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <CreditCard className="h-4 w-4 text-muted-foreground" />
              {plan ? plan.name : 'Free'} plan
              {statusBadge(subStatus)}
            </CardTitle>
            <CardDescription className="mt-1">
              {periodNote}
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={reload} disabled={loading}>
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
        </CardHeader>

        <CardContent className="pt-4">
          {/* Limits summary chips */}
          <div className="flex flex-wrap gap-3 text-sm">
            {[
              { icon: MessageSquare, label: 'Messages',   val: fmtLimit(usage?.max_messages  ?? 0) },
              { icon: Sparkles,      label: 'AI replies', val: fmtLimit(usage?.max_ai_replies ?? 0) },
              { icon: Users,         label: 'Contacts',   val: fmtLimit(usage?.max_contacts   ?? 0) },
              { icon: Building2,     label: 'Companies',  val: fmtLimit(usage?.max_companies  ?? 0) },
            ].map(({ icon: Icon, label, val }) => (
              <div
                key={label}
                className="flex items-center gap-1.5 rounded-full border border-border bg-muted/40 px-3 py-1"
              >
                <Icon className="h-3.5 w-3.5 text-muted-foreground" />
                <span className="font-medium">{val}</span>
                <span className="text-muted-foreground">{label}/mo</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* ── Usage bars ─────────────────────────────────────────────────── */}
      {usage && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Usage this period</CardTitle>
            <CardDescription>
              {fmtDate(usage.period_start)} – {fmtDate(usage.period_end)}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <UsageBar
              label="Messages sent"
              current={usage.messages_sent}
              max={usage.max_messages}
            />
            <UsageBar
              label="AI replies"
              current={usage.ai_replies}
              max={usage.max_ai_replies}
            />
            <UsageBar
              label="Contacts"
              current={usage.contacts_total}
              max={usage.max_contacts}
            />
            <UsageBar
              label="Companies"
              current={usage.companies_total}
              max={usage.max_companies}
            />
          </CardContent>
        </Card>
      )}

      {/* ── Plan grid ──────────────────────────────────────────────────── */}
      <div>
        <h2 className="mb-4 text-sm font-semibold uppercase tracking-widest text-muted-foreground">
          Plans
        </h2>

        {(checkoutError) && (
          <div className="mb-4 flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{checkoutError}</span>
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {plans.length === 0 && (
            <p className="col-span-full text-sm text-muted-foreground">
              No plans are available right now.
            </p>
          )}
          {plans.map((p) => {
            const isOnPlan   = plan?.id === p.id && isActive;
            // Only a paid gateway subscription blocks re-buying the same plan.
            // A tenant on a trial (or an admin-assigned plan) can still pay for it.
            const isPaidPlan = isOnPlan && !!subscription;
            const popular    = p.id === POPULAR_PLAN_ID;
            const isCurrent  = isOnPlan;
            return (
              <div
                key={p.id}
                className={cn(
                  'relative flex flex-col rounded-xl border p-5 transition-shadow',
                  popular && !isCurrent
                    ? 'border-primary shadow-md shadow-primary/10'
                    : 'border-border',
                  isCurrent && 'border-green-500 bg-green-50/40 dark:bg-green-900/10',
                )}
              >
                {popular && !isCurrent && (
                  <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 rounded-full bg-primary px-3 py-0.5 text-xs font-semibold text-primary-foreground">
                    Popular
                  </span>
                )}
                {isCurrent && (
                  <span className="absolute -top-2.5 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-full bg-green-500 px-3 py-0.5 text-xs font-semibold text-white">
                    <BadgeCheck className="h-3 w-3" /> Current
                  </span>
                )}

                <div className="mb-3">
                  <p className="text-sm font-semibold">{p.name}</p>
                  <p className="mt-0.5 text-2xl font-bold">
                    {fmtCurrency(p.price_inr, 'INR')}
                    {p.price_inr > 0 && (
                      <span className="text-sm font-normal text-muted-foreground">/mo</span>
                    )}
                  </p>
                  {p.price_usd > 0 && (
                    <p className="text-xs text-muted-foreground">
                      or {fmtCurrency(p.price_usd, 'USD')}/mo
                    </p>
                  )}
                  {p.trial_days > 0 && !subscription && (
                    <p className="mt-1 text-xs text-muted-foreground">{p.trial_days}-day free trial</p>
                  )}
                </div>

                <ul className="mb-4 flex-1 space-y-1.5 text-sm">
                  {planFeatures(p).map((f) => (
                    <li key={f} className="flex items-start gap-1.5">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-green-500" />
                      <span>{f}</span>
                    </li>
                  ))}
                </ul>

                {p.price_inr < 0 || p.price_usd < 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="w-full"
                    onClick={() => window.open('mailto:sales@sendly.app', '_blank')}
                  >
                    Contact sales <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
                  </Button>
                ) : isPaidPlan ? (
                  <Button variant="outline" size="sm" className="w-full" disabled>
                    Current plan
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    className="w-full"
                    variant={popular || isCurrent ? 'default' : 'outline'}
                    onClick={() => { setCheckoutError(null); setPickingPlan(p); }}
                    disabled={checkingOut}
                  >
                    {checkingOut ? (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    ) : isCurrent ? (
                      'Subscribe'
                    ) : (plan?.sort_order ?? 0) > p.sort_order ? (
                      'Downgrade'
                    ) : (
                      'Upgrade'
                    )}
                  </Button>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Invoice table ──────────────────────────────────────────────── */}
      {invoices.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Invoice history</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Receipt</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {invoices.map((inv) => (
                  <TableRow key={inv.id}>
                    <TableCell className="text-sm">{fmtDate(inv.created_at)}</TableCell>
                    <TableCell className="text-sm font-medium">
                      {fmtCurrency(inv.amount, inv.currency?.toUpperCase() === 'USD' ? 'USD' : 'INR')}
                    </TableCell>
                    <TableCell>{statusBadge(inv.status)}</TableCell>
                    <TableCell className="text-right">
                      {inv.hosted_invoice_url ? (
                        <a
                          href={inv.hosted_invoice_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                        >
                          View <ArrowUpRight className="h-3 w-3" />
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* ── Danger zone ────────────────────────────────────────────────── */}
      {isActive && (
        <div className="rounded-lg border border-destructive/30 p-4">
          <p className="text-sm font-medium text-destructive">Cancel subscription</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Your plan stays active until the end of the current billing period.
            After that, the org reverts to the free tier.
          </p>
          {cancelError && (
            <p className="mt-2 text-sm text-destructive">{cancelError}</p>
          )}
          <Button
            variant="destructive"
            size="sm"
            className="mt-3"
            onClick={() => setShowCancel(true)}
          >
            Cancel subscription
          </Button>
        </div>
      )}

      {/* ── Dialogs ────────────────────────────────────────────────────── */}
      {pickingPlan && (
        <GatewayPickerDialog
          plan={pickingPlan}
          onClose={() => setPickingPlan(null)}
          onPick={handleGatewayPick}
        />
      )}

      {showCancel && (
        <CancelDialog
          onClose={() => setShowCancel(false)}
          onConfirm={handleCancel}
          loading={cancelling}
        />
      )}
    </div>
  );
}
