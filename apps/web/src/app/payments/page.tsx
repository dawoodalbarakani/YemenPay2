"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, Plus, QrCode, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { PaymentQrDialog } from "@/components/payment-qr-dialog";
import { useApp } from "@/components/providers";
import { ListGridToggle } from "@/components/view-toggle";
import { normalizeViewMode, type ViewMode } from "@/lib/view-mode";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  downloadCsv,
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";

interface PaymentRow {
  id: string;
  amountMinor: number;
  currency: string;
  status: string;
  description: string | null;
  interactionMode: string;
  providerCode: string | null;
  providerReference: string | null;
  customerRef: string | null;
  createdAt: string;
}

interface ProviderOption {
  code: string;
  displayName: string;
  status: string;
}

const STATUS_FILTERS = [
  "all",
  "succeeded",
  "pending",
  "unknown",
  "failed",
  "cancelled",
] as const;

function PaymentsContent() {
  const { merchantId, locale, t } = useApp();
  const searchParams = useSearchParams();
  const [payments, setPayments] = React.useState<PaymentRow[]>([]);
  const [providers, setProviders] = React.useState<ProviderOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [status, setStatus] = React.useState("all");
  const [search, setSearch] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [qrIntentId, setQrIntentId] = React.useState<string | null>(null);

  const [amountMinor, setAmountMinor] = React.useState("25000");
  const [currency, setCurrency] = React.useState("YER");
  const [providerCode, setProviderCode] = React.useState("kuraimi_sandbox");
  const [interactionMode, setInteractionMode] = React.useState("direct_api");
  const [simulateOutcome, setSimulateOutcome] = React.useState("succeeded");
  const [customerRef, setCustomerRef] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [idempotencyKey, setIdempotencyKey] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [routingPreview, setRoutingPreview] = React.useState<{
    selectedProvider: {
      code: string;
      displayName: string;
      priority: number;
    } | null;
    blockedReason: string | null;
    fallbackAllowed: boolean;
  } | null>(null);

  React.useEffect(() => {
    if (!dialogOpen) return;
    let active = true;
    const qs = new URLSearchParams({
      currency,
      interactionMode,
      requestedProviderCode: providerCode,
    });
    fetch(`/api/v1/dev/routing/preview?${qs.toString()}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setRoutingPreview(data);
      })
      .catch(() => {
        if (active) setRoutingPreview(null);
      });
    return () => {
      active = false;
    };
  }, [dialogOpen, currency, interactionMode, providerCode]);

  React.useEffect(() => {
    if (searchParams.get("new") === "1") {
      setDialogOpen(true);
    }
  }, [searchParams]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        merchantId,
        status,
        search,
      });
      const [payRes, provRes] = await Promise.all([
        fetch(`/api/v1/dev/payments?${qs.toString()}`, { cache: "no-store" }),
        fetch("/api/v1/dev/providers", { cache: "no-store" }),
      ]);
      if (payRes.ok) {
        const data = await payRes.json();
        setPayments(data.payments ?? []);
      }
      if (provRes.ok) {
        const provData = await provRes.json();
        setProviders(provData.providers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId, status, search]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (event: React.FormEvent) => {
    event.preventDefault();
    setSubmitting(true);
    try {
      const parsed = Number.parseInt(amountMinor, 10);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new Error(
          locale === "ar"
            ? "أدخل مبلغاً صحيحاً أكبر من صفر بالوحدات الصغرى"
            : "Enter a positive integer minor-unit amount",
        );
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (idempotencyKey.trim()) {
        headers["Idempotency-Key"] = idempotencyKey.trim();
      }
      const res = await fetch("/api/v1/dev/payments", {
        method: "POST",
        headers,
        body: JSON.stringify({
          merchantId,
          amountMinor: parsed,
          currency,
          providerCode,
          interactionMode,
          simulateOutcome,
          customerRef,
          description: description || "Sandbox payment intent",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Failed to create payment intent",
        );
      }
      toast.success(
        data.replayed
          ? locale === "ar"
            ? "تم استرجاع الطلب المتكرر بأمان"
            : "Idempotent request replayed existing intent"
          : locale === "ar"
            ? "تم إنشاء طلب الدفع التجريبي"
            : `Created ${data.payment?.id ?? "payment intent"}`,
      );
      setDialogOpen(false);
      setCustomerRef("");
      setDescription("");
      setIdempotencyKey("");
      await load();
      if (!data.replayed && simulateOutcome === "pending" && data.payment?.id) {
        setQrIntentId(data.payment.id);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setSubmitting(false);
    }
  };

  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.payments.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.payments.subheading}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={payments.length === 0}
            onClick={() =>
              downloadCsv(
                `yemenpay-payments-${merchantId}.csv`,
                [
                  "id",
                  "amountMinor",
                  "currency",
                  "status",
                  "providerCode",
                  "providerReference",
                  "customerRef",
                  "description",
                  "createdAt",
                ],
                payments.map((p) => [
                  p.id,
                  p.amountMinor,
                  p.currency,
                  p.status,
                  p.providerCode ?? "",
                  p.providerReference ?? "",
                  p.customerRef ?? "",
                  p.description ?? "",
                  p.createdAt,
                ]),
              )
            }
          >
            <Download className="h-4 w-4" />
            <span>{t.actions.exportCsv}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw
              className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"}
            />
            <span>{t.actions.refresh}</span>
          </Button>
          <Button size="sm" asChild>
            <Link href="/payments/new">
              <Plus className="h-4 w-4" />
              <span>{t.actions.newPayment}</span>
            </Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.payments.searchPlaceholder}
            className="ps-9"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            {STATUS_FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatus(f)}
                className={
                  status === f
                    ? "whitespace-nowrap shrink-0 rounded-[4px] bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground min-h-[36px]"
                    : "whitespace-nowrap shrink-0 rounded-[4px] px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary min-h-[36px]"
                }
              >
                {f === "all" ? t.payments.allStatuses : statusLabel(f)}
              </button>
            ))}
          </div>
          <ListGridToggle
            value={viewMode}
            onChange={setViewMode}
            listLabel={t.actions.listView}
            gridLabel={t.actions.gridView}
          />
        </div>
      </div>

      {viewMode === "grid" ? (
        payments.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {payments.map((pi) => (
              <Card
                key={pi.id}
                className="flex flex-col justify-between transition-shadow hover:shadow-[var(--fluent-shadow-4)]"
              >
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-medium text-muted-foreground truncate">
                        {pi.id}
                      </p>
                      <p className="mt-0.5 text-sm font-semibold text-foreground truncate">
                        {pi.description ?? "—"}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold ${statusTextClass(pi.status)}`}
                    >
                      {statusLabel(pi.status)}
                    </span>
                  </div>

                  <p className="font-display font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                    {formatMinorAmount(pi.amountMinor, pi.currency, locale)}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                    <span className="font-mono">{pi.providerCode ?? "—"}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono truncate">
                      {pi.providerReference ?? "—"}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDateTime(pi.createdAt, locale)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-border px-5 py-3">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 min-h-[32px] px-2 text-xs"
                    aria-label={`${t.qr.button} ${pi.id}`}
                    onClick={() => setQrIntentId(pi.id)}
                  >
                    <QrCode className="h-3.5 w-3.5" />
                    <span>{t.qr.button}</span>
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/payments/${pi.id}`}>
                      {t.actions.viewDetails}
                    </Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {loading ? "..." : t.overview.empty}
            </CardContent>
          </Card>
        )
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{locale === "ar" ? "الطلب" : "Intent"}</TableHead>
                  <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                  <TableHead>
                    {locale === "ar" ? "المزود" : "Provider"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "المرجع" : "Reference"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((pi) => (
                  <TableRow key={pi.id}>
                    <TableCell>
                      <p className="font-mono text-xs font-medium">{pi.id}</p>
                      <p className="max-w-xs truncate text-xs text-muted-foreground">
                        {pi.description ?? "—"}
                      </p>
                    </TableCell>
                    <TableCell className="font-mono font-medium tabular-nums">
                      {formatMinorAmount(pi.amountMinor, pi.currency, locale)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {pi.providerCode ?? "—"}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {pi.providerReference ?? "—"}
                    </TableCell>
                    <TableCell
                      className={`text-sm font-medium ${statusTextClass(pi.status)}`}
                    >
                      {statusLabel(pi.status)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(pi.createdAt, locale)}
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-9 min-h-[36px] px-2 text-xs"
                          aria-label={`${t.qr.button} ${pi.id}`}
                          onClick={() => setQrIntentId(pi.id)}
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">
                            {t.qr.button}
                          </span>
                        </Button>
                        <Link
                          href={`/payments/${pi.id}`}
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          {t.actions.viewDetails}
                        </Link>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {!payments.length ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : t.overview.empty}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.payments.createTitle}</DialogTitle>
            <DialogDescription>{t.payments.createDesc}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pay-amount">{t.payments.amountLabel}</Label>
                <Input
                  id="pay-amount"
                  inputMode="numeric"
                  required
                  value={amountMinor}
                  onChange={(e) => setAmountMinor(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pay-currency">{t.payments.currencyLabel}</Label>
                <select
                  id="pay-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="YER">YER</option>
                  <option value="USD">USD</option>
                  <option value="SAR">SAR</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pay-provider">{t.payments.providerLabel}</Label>
                <select
                  id="pay-provider"
                  value={providerCode}
                  onChange={(e) => setProviderCode(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {providers.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.displayName}
                      {p.status !== "active" ? " (inactive)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pay-mode">{t.payments.modeLabel}</Label>
                <select
                  id="pay-mode"
                  value={interactionMode}
                  onChange={(e) => setInteractionMode(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="direct_api">direct_api</option>
                  <option value="redirect">redirect</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pay-outcome">{t.payments.outcomeLabel}</Label>
              <select
                id="pay-outcome"
                value={simulateOutcome}
                onChange={(e) => setSimulateOutcome(e.target.value)}
                className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="succeeded">{t.status.succeeded}</option>
                <option value="pending">{t.status.pending}</option>
                <option value="unknown">{t.status.unknown}</option>
                <option value="failed">{t.status.failed}</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="pay-customer">{t.payments.customerLabel}</Label>
                <Input
                  id="pay-customer"
                  value={customerRef}
                  onChange={(e) => setCustomerRef(e.target.value)}
                  placeholder="CUST-1024"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pay-idem">{t.payments.idempotencyLabel}</Label>
                <Input
                  id="pay-idem"
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  placeholder="order-1024"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pay-desc">{t.payments.descriptionLabel}</Label>
              <Input
                id="pay-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  locale === "ar"
                    ? "فاتورة متجر تجريبية"
                    : "Sandbox invoice order"
                }
              />
            </div>

            {routingPreview ? (
              <div
                className={
                  routingPreview.blockedReason
                    ? "rounded-[4px] border border-[#c50f1f]/30 bg-[#fde7e9] px-3 py-2 text-xs text-[#8e0b16] dark:border-[#f1707b]/30 dark:bg-[#3d1a1e] dark:text-[#f5b4ba]"
                    : "rounded-[4px] border border-[#107c10]/30 bg-[#dff6dd] px-3 py-2 text-xs text-[#0b5a0b] dark:border-[#54b054]/30 dark:bg-[#1a331a] dark:text-[#a8e0a8]"
                }
              >
                <p className="font-medium">
                  {routingPreview.blockedReason
                    ? `${t.payments.routingBlocked}: ${routingPreview.blockedReason}`
                    : `${t.payments.routingReady}: ${routingPreview.selectedProvider?.displayName} (priority ${routingPreview.selectedProvider?.priority})`}
                </p>
                <p className="mt-0.5 text-[11px] opacity-85">
                  {t.payments.noFallbackTag}
                </p>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                {t.actions.close}
              </Button>
              <Button
                type="submit"
                disabled={submitting || Boolean(routingPreview?.blockedReason)}
              >
                {t.actions.create}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <PaymentQrDialog
        intentId={qrIntentId}
        open={Boolean(qrIntentId)}
        onOpenChange={(next) => {
          if (!next) setQrIntentId(null);
        }}
        onPaid={() => void load()}
      />
    </div>
  );
}

export default function PaymentsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-xl bg-secondary/60" />
      }
    >
      <PaymentsContent />
    </React.Suspense>
  );
}
