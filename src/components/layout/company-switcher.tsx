"use client";

import { useState } from "react";
import { Building2, Check, ChevronDown, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useCompanies } from "@/hooks/use-companies";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// ── New company dialog ────────────────────────────────────

function NewCompanyDialog({
  open,
  onClose,
  onCreate,
  creating,
}: {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string) => Promise<void>;
  creating: boolean;
}) {
  const [name, setName] = useState("");

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await onCreate(name.trim());
    setName("");
  };

  return (
    // Modal backdrop
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-background/70 backdrop-blur-sm"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-border bg-card p-6 shadow-2xl">
        <h2 className="mb-1 text-base font-semibold text-foreground">New company</h2>
        <p className="mb-5 text-sm text-muted-foreground">
          Add another business to your account. Each company gets its own inbox,
          contacts, and WhatsApp connection.
        </p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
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
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating || !name.trim()}
              className="flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {creating && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              Create company
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Company Switcher ──────────────────────────────────────

export function CompanySwitcher() {
  const {
    companies,
    loading,
    switchCompany,
    switching,
    createCompany,
    creating,
  } = useCompanies();

  const [dialogOpen, setDialogOpen] = useState(false);

  const active = companies.find((c) => c.is_active) ?? companies[0];

  const handleSwitch = async (id: string) => {
    if (id === active?.id) return;
    try {
      await switchCompany(id);
      // page reloads on success; toast only shown if reload is slow
      toast.loading("Switching company…");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to switch company.");
    }
  };

  const handleCreate = async (name: string) => {
    const err = await createCompany(name);
    if (err) {
      if (err.toLowerCase().includes("plan")) {
        toast.error("Company limit reached. Upgrade your plan to add more.");
      } else {
        toast.error(err);
      }
    } else {
      toast.success("Company created.");
      setDialogOpen(false);
    }
  };

  // Plan limit
  const org = companies[0];
  // We derive max from the fact that we know the org's max_companies
  // only via the GET response — stored in the first company's org.
  // For the switcher we just check if we're at the limit.
  // The real enforcement is server-side.
  const atLimit = false; // server enforces; we surface the error from createCompany

  if (loading) {
    return (
      <div className="flex h-10 items-center gap-2 px-3">
        <Building2 className="h-4 w-4 animate-pulse text-muted-foreground" />
        <span className="h-3 w-28 animate-pulse rounded bg-muted" />
      </div>
    );
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            // Sits on the dark sidebar rail, so it uses sidebar tokens.
            "flex w-full items-center gap-2.5 rounded-xl border border-sidebar-border bg-sidebar-accent/60 px-3 py-2",
            "text-left text-sm font-semibold text-sidebar-foreground transition-colors",
            "hover:bg-sidebar-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
            switching && "opacity-60 pointer-events-none",
          )}
        >
          {/* Company avatar */}
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold text-white"
            style={{ background: companyColor(active?.name ?? "") }}
          >
            {initials(active?.name ?? "?")}
          </span>

          <span className="min-w-0 flex-1">
            <span className="block truncate">{active?.name ?? "Select company"}</span>
            <span className="block truncate font-mono text-[10px] font-normal uppercase tracking-wider text-sidebar-muted">
              {active?.role ?? ""}
            </span>
          </span>

          {switching ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sidebar-muted" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-sidebar-muted" />
          )}
        </DropdownMenuTrigger>

        <DropdownMenuContent
          align="start"
          sideOffset={6}
          className="w-64 rounded-2xl border border-border bg-popover p-1.5 shadow-xl"
        >
          {/* Company list */}
          {companies.map((c) => (
            <DropdownMenuItem
              key={c.id}
              onClick={() => handleSwitch(c.id)}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm",
                "focus:bg-muted focus:text-foreground",
                c.is_active && "bg-primary/8 font-medium text-primary focus:bg-primary/12",
              )}
            >
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white"
                style={{ background: companyColor(c.name) }}
              >
                {initials(c.name)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate">{c.name}</span>
                <span className="block truncate text-[10px] text-muted-foreground capitalize">
                  {c.role}
                </span>
              </span>
              {c.is_active && (
                <Check className="h-3.5 w-3.5 shrink-0 text-primary" />
              )}
            </DropdownMenuItem>
          ))}

          <DropdownMenuSeparator className="my-1 bg-border" />

          {/* New company */}
          <DropdownMenuItem
            onClick={() => setDialogOpen(true)}
            className={cn(
              "flex cursor-pointer items-center gap-2.5 rounded-xl px-2.5 py-2 text-sm",
              "text-muted-foreground hover:text-foreground focus:bg-muted focus:text-foreground",
              atLimit && "opacity-50",
            )}
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-dashed border-border">
              <Plus className="h-3.5 w-3.5" />
            </span>
            <span className="flex-1">Add company</span>
          </DropdownMenuItem>

          {/* Plan limit hint */}
          {companies.length > 0 && (
            <p className="px-3 pb-1 pt-0.5 text-[10px] text-muted-foreground">
              {companies.length} {companies.length === 1 ? "company" : "companies"} in your plan
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <NewCompanyDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        onCreate={handleCreate}
        creating={creating}
      />
    </>
  );
}

// ── Helpers ───────────────────────────────────────────────

/** First 1-2 initials from a name. */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

/** Deterministic colour from a string — same name always gets same colour. */
function companyColor(name: string): string {
  const COLORS = [
    "#0a5c66", // teal (matches --rail)
    "#2450e0", // blue
    "#7c3aed", // violet
    "#059669", // green
    "#d97706", // amber
    "#db2777", // pink
    "#0891b2", // cyan
    "#9333ea", // purple
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0;
  }
  return COLORS[hash % COLORS.length];
}
