"use client";

import { useState, useEffect, useCallback } from "react";
import type { CompanySummary } from "@/types";

interface UseCompaniesResult {
  companies: CompanySummary[];
  loading: boolean;
  error: string | null;
  reload: () => void;
  /**
   * Switch to a different company.
   * Calls POST /api/account/switch, then does a full page reload
   * so all Realtime subscriptions and RLS-scoped caches are cleared.
   */
  switchCompany: (accountId: string) => Promise<void>;
  switching: boolean;
  /**
   * Create a new company inside the caller's organization.
   * Returns null on success, or an error string.
   */
  createCompany: (name: string) => Promise<string | null>;
  creating: boolean;
}

export function useCompanies(): UseCompaniesResult {
  const [companies, setCompanies] = useState<CompanySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [switching, setSwitching] = useState(false);
  const [creating, setCreating] = useState(false);

  const reload = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch("/api/account/companies")
      .then((r) => r.json())
      .then((json: { companies?: CompanySummary[]; error?: string }) => {
        if (json.error) throw new Error(json.error);
        setCompanies(json.companies ?? []);
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : "Failed to load companies.");
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const switchCompany = useCallback(async (accountId: string) => {
    setSwitching(true);
    try {
      const res = await fetch("/api/account/switch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account_id: accountId }),
      });
      if (!res.ok) {
        const json = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(json.error ?? "Failed to switch company.");
      }
      // Full page reload — clears all Realtime subs, cached queries,
      // and unread counts for the previous company.
      window.location.reload();
    } catch (e) {
      setSwitching(false);
      throw e;
    }
    // Note: setSwitching(false) is intentionally omitted on the success
    // path — the page reloads before it matters.
  }, []);

  const createCompany = useCallback(async (name: string): Promise<string | null> => {
    setCreating(true);
    try {
      const res = await fetch("/api/account/companies", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const json = (await res.json().catch(() => ({}))) as {
        company?: CompanySummary;
        error?: string;
        message?: string;
      };
      if (!res.ok) return json.message ?? json.error ?? "Failed to create company.";
      reload();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : "Failed to create company.";
    } finally {
      setCreating(false);
    }
  }, [reload]);

  return { companies, loading, error, reload, switchCompany, switching, createCompany, creating };
}
