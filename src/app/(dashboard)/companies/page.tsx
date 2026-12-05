"use client";

import { PageEyebrow } from "@/components/layout/page-eyebrow";
import { useState } from "react";
import { Building2, Check, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/use-auth";
import { useCompanies } from "@/hooks/use-companies";
import { cn } from "@/lib/utils";

export default function CompaniesPage() {
  const { isOwner } = useAuth();
  const {
    companies,
    loading,
    switching,
    switchCompany,
    createCompany,
    creating,
  } = useCompanies();

  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState("");

  const handleSwitch = async (id: string) => {
    try {
      toast.loading("Switching company…", { id: "switch" });
      await switchCompany(id);
    } catch (e) {
      toast.dismiss("switch");
      toast.error(e instanceof Error ? e.message : "Failed to switch.");
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const err = await createCompany(name.trim());
    if (err) {
      if (err.includes("plan")) {
        toast.error("Company limit reached — upgrade your plan to add more.");
      } else {
        toast.error(err);
      }
    } else {
      toast.success(`"${name.trim()}" created.`);
      setName("");
      setShowForm(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <PageEyebrow group="groupSetup" />
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-foreground">Companies</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            All businesses in your account. Switch between them or add a new one.
          </p>
        </div>
        {isOwner && (
          <button
            onClick={() => setShowForm((v) => !v)}
            className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            <Plus className="h-4 w-4" />
            New company
          </button>
        )}
      </div>

      {/* Create form */}
      {showForm && (
        <form
          onSubmit={handleCreate}
          className="flex items-end gap-3 rounded-2xl border border-primary/30 bg-primary/5 p-4"
        >
          <div className="flex-1">
            <label className="mb-1.5 block text-xs font-medium text-muted-foreground">
              Company name
            </label>
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              placeholder="e.g. Acme Wellness"
              className="w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20"
            />
          </div>
          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="flex h-[42px] items-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
          >
            {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Create
          </button>
          <button
            type="button"
            onClick={() => { setShowForm(false); setName(""); }}
            className="h-[42px] rounded-xl border border-border px-4 text-sm font-medium text-muted-foreground hover:bg-muted"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Company list */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
            <div key={i} className="h-20 animate-pulse rounded-2xl bg-muted" />
          ))}
        </div>
      ) : (
        <ul className="space-y-3">
          {companies.map((c) => (
            <li
              key={c.id}
              className={cn(
                "flex items-center gap-4 rounded-2xl border p-4 transition-colors",
                c.is_active
                  ? "border-primary/40 bg-primary/5"
                  : "border-border bg-card hover:bg-muted/40",
              )}
            >
              {/* Avatar */}
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                style={{ background: colorFor(c.name) }}
              >
                {initials(c.name)}
              </span>

              {/* Info */}
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 font-semibold text-foreground">
                  {c.name}
                  {c.is_active && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-primary">
                      <Check className="h-3 w-3" />
                      Active
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-xs capitalize text-muted-foreground">
                  {c.role} · {c.default_currency}
                </p>
              </div>

              {/* Switch button */}
              {!c.is_active && (
                <button
                  disabled={switching}
                  onClick={() => handleSwitch(c.id)}
                  className="flex shrink-0 items-center gap-1.5 rounded-xl border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground hover:border-primary/40 hover:text-primary disabled:opacity-50"
                >
                  {switching ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Building2 className="h-3.5 w-3.5" />
                  )}
                  Switch
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Empty state */}
      {!loading && companies.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border p-12 text-center">
          <Building2 className="mx-auto mb-3 h-10 w-10 text-muted-foreground/40" />
          <p className="font-semibold text-foreground">No companies yet</p>
          <p className="mt-1 text-sm text-muted-foreground">
            Your first company will appear here once your account is set up.
          </p>
        </div>
      )}
    </div>
  );
}

function initials(name: string): string {
  const p = name.trim().split(/\s+/).filter(Boolean);
  if (!p.length) return "?";
  if (p.length === 1) return p[0].slice(0, 2).toUpperCase();
  return (p[0][0] + p[1][0]).toUpperCase();
}

function colorFor(name: string): string {
  const COLORS = ["#0a5c66","#2450e0","#7c3aed","#059669","#d97706","#db2777","#0891b2","#9333ea"];
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return COLORS[h % COLORS.length];
}
