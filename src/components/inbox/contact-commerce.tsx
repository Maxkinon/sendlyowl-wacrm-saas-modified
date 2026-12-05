"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { CalendarClock, Plus, ShoppingBag } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { BookingFormDialog } from "@/components/commerce/booking-form-dialog";
import { OrderDetailSheet } from "@/components/commerce/order-detail-sheet";
import { OrderFormDialog } from "@/components/commerce/order-form-dialog";
import {
  StatusChip,
  formatMoney,
  type BookingRow,
  type ContactRef,
  type OrderRow,
} from "@/components/commerce/shared";

/**
 * Inbox contact panel: the customer's journey (spend, orders, next
 * booking) plus quick "new order / new booking" actions bound to the
 * open conversation.
 */
export function ContactCommerce({
  contact,
  conversationId,
}: {
  contact: ContactRef;
  conversationId?: string | null;
}) {
  const t = useTranslations("Inbox.commerce");
  const format = useFormatter();
  const { canSendMessages } = useAuth();
  const [orders, setOrders] = useState<OrderRow[] | null>(null);
  const [orderCount, setOrderCount] = useState(0);
  const [bookings, setBookings] = useState<BookingRow[] | null>(null);
  const [orderOpen, setOrderOpen] = useState(false);
  const [bookingOpen, setBookingOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<OrderRow | null>(null);
  const [selected, setSelected] = useState<OrderRow | null>(null);
  const [editingBooking, setEditingBooking] = useState<BookingRow | null>(null);

  const load = useCallback(async () => {
    const [o, b] = await Promise.all([
      fetch(`/api/orders?contact_id=${contact.id}&limit=50`).then((r) => (r.ok ? r.json() : null)),
      fetch(
        `/api/bookings?contact_id=${contact.id}&from=${encodeURIComponent(new Date().toISOString())}&limit=3`,
      ).then((r) => (r.ok ? r.json() : null)),
    ]);
    setOrders((o?.data ?? []) as OrderRow[]);
    setOrderCount(o?.count ?? 0);
    setBookings((b?.data ?? []) as BookingRow[]);
  }, [contact.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const paid = (orders ?? []).filter((o) => o.payment_status === "paid");
  const currency = paid[0]?.currency ?? orders?.[0]?.currency ?? "USD";
  const spend = paid.filter((o) => o.currency === currency).reduce((s, o) => s + Number(o.total), 0);
  const next = bookings?.[0] ?? null;

  return (
    <div className="space-y-4">
      <div>
        <p className="eyebrow px-1 text-muted-foreground">{t("journey")}</p>
        <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
          <div className="rounded-lg bg-muted px-2 py-2">
            <dt className="text-[10px] text-muted-foreground">{t("orders")}</dt>
            <dd className="num text-sm font-semibold">{orders ? orderCount : "–"}</dd>
          </div>
          <div className="col-span-2 rounded-lg bg-muted px-2 py-2">
            <dt className="text-[10px] text-muted-foreground">{t("spent")}</dt>
            <dd className="num truncate text-sm font-semibold">{orders ? formatMoney(spend, currency) : "–"}</dd>
          </div>
        </dl>
        {next ? (
          <button
            type="button"
            onClick={() => {
              setEditingBooking(next);
              setBookingOpen(true);
            }}
            className="mt-2 flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2 text-left hover:bg-muted/60"
          >
            <CalendarClock className="size-4 shrink-0 text-primary" />
            <span className="min-w-0">
              <span className="block truncate text-xs font-medium text-foreground">{next.service_name}</span>
              <span className="num block text-[11px] text-muted-foreground">
                {format.dateTime(new Date(next.starts_at), {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  hour: "numeric",
                  minute: "2-digit",
                })}
              </span>
            </span>
          </button>
        ) : null}
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <p className="eyebrow flex items-center gap-1.5 px-1 text-muted-foreground">
            <ShoppingBag className="size-3" />
            {t("recentOrders")}
          </p>
          {orderCount > 3 ? (
            <Link href="/orders" className="text-[11px] font-medium text-primary hover:underline">
              {t("viewAll")}
            </Link>
          ) : null}
        </div>
        <div className="mt-2 space-y-1.5">
          {orders === null ? null : orders.length === 0 ? (
            <p className="px-1 text-xs text-muted-foreground">{t("noOrders")}</p>
          ) : (
            orders.slice(0, 3).map((o) => (
              <button
                key={o.id}
                type="button"
                onClick={() => setSelected(o)}
                className="w-full rounded-lg bg-muted px-3 py-2 text-left hover:bg-muted/70"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="num text-xs font-semibold text-foreground">{o.order_number}</span>
                  <span className="num text-xs font-medium">{formatMoney(o.total, o.currency)}</span>
                </span>
                <span className="mt-1 flex items-center justify-between gap-2">
                  <span className="truncate text-[11px] text-muted-foreground">
                    {o.items[0]?.name ?? "—"}
                    {o.items.length > 1 ? ` +${o.items.length - 1}` : ""}
                  </span>
                  <StatusChip kind="order" value={o.status} className="text-[10px]" />
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {canSendMessages ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setEditingOrder(null);
              setOrderOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-border px-2 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Plus className="size-3" />
            {t("newOrder")}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditingBooking(null);
              setBookingOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1 rounded-lg border border-border px-2 py-1.5 text-xs font-medium text-foreground hover:bg-muted"
          >
            <Plus className="size-3" />
            {t("newBooking")}
          </button>
        </div>
      ) : null}

      <OrderFormDialog
        open={orderOpen}
        onOpenChange={setOrderOpen}
        order={editingOrder}
        defaultContact={contact}
        conversationId={conversationId}
        source="inbox"
        onSaved={load}
      />
      <BookingFormDialog
        open={bookingOpen}
        onOpenChange={setBookingOpen}
        booking={editingBooking}
        defaultContact={contact}
        conversationId={conversationId}
        source="inbox"
        onSaved={load}
      />
      <OrderDetailSheet
        order={selected}
        onOpenChange={(open) => !open && setSelected(null)}
        onChanged={(o) => {
          setSelected(o);
          load();
        }}
        onEdit={(o) => {
          setSelected(null);
          setEditingOrder(o);
          setOrderOpen(true);
        }}
        onDeleted={() => {
          setSelected(null);
          load();
        }}
      />
    </div>
  );
}
