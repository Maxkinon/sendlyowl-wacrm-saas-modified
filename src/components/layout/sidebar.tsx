"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { CompanySwitcher } from "@/components/layout/company-switcher";
import {
  Bot,
  Building2,
  CalendarClock,
  ChevronsLeft,
  ChevronsRight,
  CreditCard,
  Crown,
  GitBranch,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Package,
  Plug,
  PlugZap,
  Radio,
  Settings,
  ShoppingBag,
  Shield,
  TicketCheck,
  User,
  UserCog,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import type { AccountRole } from "@/lib/auth/roles";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

// Per-role chip metadata, tuned for the dark sidebar rail.
const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    className: "border-amber-400/40 bg-amber-400/10 text-amber-200",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    className: "border-sidebar-primary/40 bg-sidebar-primary/15 text-sidebar-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    className: "border-sidebar-border bg-sidebar-accent text-sidebar-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    className: "border-sidebar-border bg-transparent text-sidebar-muted",
  },
};

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutGrid;
  /** Small "Beta" chip after the label. Informational only. */
  beta?: boolean;
  /**
   * For /settings?tab=… links: every tab value that should mark this
   * item active (e.g. Channels covers both the WhatsApp and Channels tabs).
   */
  tabs?: string[];
}

interface NavGroup {
  labelKey: string;
  items: NavItem[];
}

// Grouped like the reference design: Work / Grow / Setup.
const NAV_GROUPS: NavGroup[] = [
  {
    labelKey: "groupWork",
    items: [
      { href: "/dashboard", labelKey: "overview", icon: LayoutGrid },
      { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
      { href: "/contacts", labelKey: "contacts", icon: Users },
      { href: "/pipelines", labelKey: "pipelines", icon: GitBranch },
      { href: "/orders", labelKey: "orders", icon: ShoppingBag },
      { href: "/bookings", labelKey: "bookings", icon: CalendarClock },
      { href: "/tickets", labelKey: "tickets", icon: TicketCheck },
    ],
  },
  {
    labelKey: "groupGrow",
    items: [
      { href: "/products", labelKey: "products", icon: Package },
      { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
      { href: "/automations", labelKey: "automations", icon: Zap },
      { href: "/flows", labelKey: "flows", icon: Workflow, beta: true },
      { href: "/agents", labelKey: "aiAgents", icon: Bot },
    ],
  },
  {
    labelKey: "groupSetup",
    items: [
      { href: "/settings?tab=whatsapp", labelKey: "channels", icon: PlugZap, tabs: ["whatsapp", "channels"] },
      { href: "/settings?tab=billing", labelKey: "billing", icon: CreditCard, tabs: ["billing"] },
      { href: "/settings?tab=members", labelKey: "team", icon: UsersRound, tabs: ["members"] },
      { href: "/integrations", labelKey: "integrations", icon: Plug },
      { href: "/companies", labelKey: "companies", icon: Building2 },
      { href: "/settings", labelKey: "settings", icon: Settings },
    ],
  },
];

// Settings tabs that have their own sidebar entry; the plain
// "Settings" item is active for every other tab.
const TABS_WITH_OWN_ITEM = new Set(
  NAV_GROUPS.flatMap((g) => g.items.flatMap((i) => i.tabs ?? [])),
);

function isItemActive(item: NavItem, pathname: string, tab: string | null): boolean {
  if (item.tabs) return pathname === "/settings" && !!tab && item.tabs.includes(tab);
  if (item.href === "/settings") {
    return pathname.startsWith("/settings") && !(tab && TABS_WITH_OWN_ITEM.has(tab));
  }
  if (item.href === "/dashboard") return pathname === "/dashboard";
  return pathname === item.href || pathname.startsWith(`${item.href}/`);
}

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  /** Desktop icon-only mode. Controlled by the dashboard shell. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

export function Sidebar({
  open = false,
  onClose,
  collapsed = false,
  onToggleCollapsed,
}: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, signOut } = useAuth();

  // Show the account strip only when it adds information (see the
  // signup trigger: a solo account is named after its owner).
  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  // Close the drawer when the route changes.
  useEffect(() => {
    onClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  // Lock body scroll and allow Escape to close while the mobile drawer is open.
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  // Collapsed only applies on desktop; the mobile drawer is always full width.
  const c = collapsed;

  return (
    <>
      {/* Backdrop — mobile only, while the drawer is open */}
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-foreground/30 backdrop-blur-[2px] transition-opacity lg:hidden",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        )}
      />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
          "transition-[transform,width] duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          "lg:static lg:z-0 lg:translate-x-0",
          c ? "lg:w-[76px]" : "lg:w-60",
        )}
        aria-label={t("primaryNav")}
      >
        {/* Brand + company switcher */}
        <div className={cn("flex shrink-0 flex-col gap-3 px-3 pb-3 pt-3", c && "lg:items-center")}>
          <div className="flex items-center justify-between">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 rounded-lg px-1.5 py-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary text-sm font-extrabold text-sidebar-primary-foreground">
                S
              </span>
              <span className={cn("text-[15px] font-extrabold tracking-tight", c && "lg:hidden")}>
                {t("title")}
              </span>
            </Link>
            <button
              type="button"
              onClick={onClose}
              aria-label={t("closeMenu")}
              className="flex size-9 items-center justify-center rounded-md text-sidebar-muted hover:bg-sidebar-accent hover:text-sidebar-foreground lg:hidden"
            >
              <X className="size-5" />
            </button>
          </div>
          {!profileLoading && (
            <div className={cn(c && "lg:hidden")}>
              <CompanySwitcher />
            </div>
          )}
        </div>

        {/* Navigation. useSearchParams needs a Suspense boundary; the
            fallback renders the same list without settings-tab highlighting. */}
        <nav className="scrollbar-thin flex-1 overflow-y-auto overflow-x-hidden px-3 pb-4">
          <Suspense fallback={<NavGroups pathname={pathname} tab={null} collapsed={c} />}>
            <NavGroupsWithTab pathname={pathname} collapsed={c} />
          </Suspense>
        </nav>

        {/* Collapse toggle — desktop only */}
        {onToggleCollapsed && (
          <div className="hidden shrink-0 px-3 pb-2 lg:block">
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label={c ? t("expandMenu") : t("collapseMenu")}
              title={c ? t("expandMenu") : t("collapseMenu")}
              className={cn(
                "flex h-8 w-full items-center gap-2 rounded-lg px-3 text-xs text-sidebar-muted transition-colors",
                "hover:bg-sidebar-accent hover:text-sidebar-foreground",
                c && "justify-center px-0",
              )}
            >
              {c ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
              <span className={cn(c && "sr-only")}>{t("collapseMenu")}</span>
            </button>
          </div>
        )}

        {/* User section */}
        <div className="shrink-0 border-t border-sidebar-border p-3">
          {showAccountStrip && account?.name && !c ? (
            <div className="mb-2 flex items-center gap-2 px-2 text-xs text-sidebar-muted">
              <UsersRound className="size-3.5 shrink-0" />
              <span className="truncate" title={account.name}>{account.name}</span>
              {accountRole ? (() => {
                const meta = ROLE_CHIP[accountRole];
                const Icon = meta.icon;
                return (
                  <span className={cn(
                    "ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider",
                    meta.className,
                  )}>
                    <Icon className="size-3" />
                    {t(meta.labelKey)}
                  </span>
                );
              })() : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger
              className={cn(
                "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors",
                "hover:bg-sidebar-accent focus:bg-sidebar-accent focus:outline-none data-popup-open:bg-sidebar-accent",
                c && "lg:justify-center lg:px-0",
              )}
            >
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage src={profile.avatar_url} alt={profile.full_name ?? t("defaultAvatar")} />
                ) : null}
                <AvatarFallback className="bg-sidebar-primary/20 text-sm font-semibold text-sidebar-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className={cn("min-w-0 flex-1", c && "lg:hidden")}>
                <p className="truncate text-sm font-semibold">{profile?.full_name ?? t("defaultUser")}</p>
                <p className="truncate font-mono text-[11px] text-sidebar-muted">{profile?.email ?? ""}</p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={<Link href="/settings?tab=profile" onClick={onClose} className="text-popover-foreground focus:bg-accent focus:text-accent-foreground" />}
              >
                <User className="size-4" />
                {t("menuProfile")}
              </DropdownMenuItem>
              <DropdownMenuItem
                render={<Link href="/settings" onClick={onClose} className="text-popover-foreground focus:bg-accent focus:text-accent-foreground" />}
              >
                <Settings className="size-4" />
                {t("menuSettings")}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem onClick={signOut} className="text-popover-foreground focus:bg-accent focus:text-accent-foreground">
                <LogOut className="size-4" />
                {t("menuSignOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}

function NavGroupsWithTab({ pathname, collapsed }: { pathname: string; collapsed: boolean }) {
  const tab = useSearchParams().get("tab");
  return <NavGroups pathname={pathname} tab={tab} collapsed={collapsed} />;
}

function NavGroups({
  pathname,
  tab,
  collapsed,
}: {
  pathname: string;
  tab: string | null;
  collapsed: boolean;
}) {
  const t = useTranslations("Sidebar");
  const totalUnread = useTotalUnread();

  return (
    <div className="flex flex-col gap-3">
      {NAV_GROUPS.map((group) => (
        <div key={group.labelKey}>
          <p className={cn("eyebrow mb-1.5 px-3 !text-sidebar-muted", collapsed && "lg:sr-only")}>
            {t(group.labelKey)}
          </p>
          {collapsed && <div className="mx-auto mb-2 hidden h-px w-6 bg-sidebar-border lg:block" />}
          <ul className="flex flex-col gap-0.5">
            {group.items.map((item) => {
              const active = isItemActive(item, pathname, tab);
              const showUnread = item.href === "/inbox" && totalUnread > 0;
              const label = t(item.labelKey);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    title={collapsed ? label : undefined}
                    className={cn(
                      "group relative flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors lg:py-[5px]",
                      active
                        ? "bg-sidebar-accent text-sidebar-accent-foreground"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                      collapsed && "lg:justify-center lg:px-0",
                    )}
                  >
                    {active && (
                      <span aria-hidden className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-sidebar-primary" />
                    )}
                    <item.icon className={cn("size-4 shrink-0", active ? "text-sidebar-primary" : "text-sidebar-muted group-hover:text-sidebar-foreground")} />
                    <span className={cn("flex-1 truncate", collapsed && "lg:sr-only")}>{label}</span>
                    {item.beta && !collapsed && (
                      <span className="rounded-full border border-amber-400/40 bg-amber-400/10 px-1.5 py-px font-mono text-[9px] font-semibold uppercase tracking-wider text-amber-200">
                        {t("beta")}
                      </span>
                    )}
                    {showUnread && (
                      <span
                        aria-label={t("unreadConversations", { count: totalUnread })}
                        className={cn(
                          "flex h-5 min-w-5 items-center justify-center rounded-full bg-sidebar-primary px-1.5 font-mono text-[10px] font-semibold text-sidebar-primary-foreground",
                          collapsed && "lg:absolute lg:right-1.5 lg:top-0.5 lg:h-4 lg:min-w-4 lg:px-1",
                        )}
                      >
                        {totalUnread > 99 ? "99+" : totalUnread}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
