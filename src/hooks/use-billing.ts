"use client";

import { useState, useEffect, useCallback } from "react";
import type { Subscription, Invoice, UsageCounters, Plan } from "@/types";

export interface BillingOrganization {
  plan_id: string | null;
  status: string;
  trial_ends_at: string | null;
}

interface BillingData {
  subscription: (Subscription & { plans: Plan }) | null;
  invoices: Invoice[];
  usage: UsageCounters | null;
  /** The org's own plan + trial (set at signup or by a super admin). */
  organization: BillingOrganization | null;
  /** Active plans to offer, from the database. */
  plans: Plan[];
}

interface UseBillingResult extends BillingData {
  loading: boolean;
  error: string | null;
  reload: () => void;
  /**
   * Start a checkout session.
   * Returns { gateway, session_url } for Stripe (caller redirects)
   * or    { gateway, subscription_id, key_id, ... } for Razorpay (caller opens modal).
   */
  checkout: (planId: string, gateway: "razorpay" | "stripe") => Promise<Record<string, unknown>>;
  checkingOut: boolean;
}

const EMPTY: BillingData = {
  subscription: null,
  invoices: [],
  usage: null,
  organization: null,
  plans: [],
};

export function useBilling(): UseBillingResult {
  const [data, setData]           = useState<BillingData>(EMPTY);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState<string | null>(null);
  const [checkingOut, setCheckingOut] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/billing")
      .then((r) => r.json())
      .then((json: Partial<BillingData> & { error?: string }) => {
        if (json.error) throw new Error(json.error);
        setData({
          subscription: json.subscription ?? null,
          invoices:     json.invoices ?? [],
          usage:        json.usage ?? null,
          organization: json.organization ?? null,
          plans:        json.plans ?? [],
        });
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Failed to load billing."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  const checkout = useCallback(async (planId: string, gateway: "razorpay" | "stripe") => {
    setCheckingOut(true);
    try {
      const res = await fetch("/api/billing/checkout", {
        method:  "POST",
        headers: { "Content-Type": "application/json" },
        body:    JSON.stringify({ plan_id: planId, gateway }),
      });
      const json = await res.json() as Record<string, unknown>;
      if (!res.ok) throw new Error((json.error as string | undefined) ?? "Checkout failed.");
      return json;
    } finally {
      setCheckingOut(false);
    }
  }, []);

  return { ...data, loading, error, reload, checkout, checkingOut };
}
