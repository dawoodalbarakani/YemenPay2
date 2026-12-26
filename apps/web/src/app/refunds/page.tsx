"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, ExternalLink, Plus, RefreshCw, Search } from "lucide-react";
import { useApp } from "@/components/providers";
import { ListGridToggle } from "@/components/view-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import {
  filterItemsByQuery,
  normalizeViewMode,
  type ViewMode,
} from "@/lib/view-mode";

interface RefundRow {
  id: string;
  paymentIntentId: string;
  paymentAttemptId: string;
  merchantId: string;
  providerCode: string;
  idempotencyKey: string;
  amountMinor: number;
  currency: string;
  status: string;
  reason: string;
  providerRefundRef: string | null;
  createdAt: string;
}

interface RefundsResponse {
  refunds: RefundRow[];
  metrics: {
    totalCount: number;
    succeededCount: number;
    unknownCount: number;
    failedCount: number;
    succeededByCurrency: Record<string, number>;
  };
}

const REFUND_STATUS_FILTERS = [
  "all",
  "succeeded",
  "unknown",
  "failed",
] as const;

function RefundsContent() {
  const { merchantId, locale, t } = useApp();
  const searchParams = useSearchParams();
  const [data, setData] = React.useState<RefundsResponse | null>(null);
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        merchantId,
        status: statusFilter,
      });
      const res = await fetch(`/api/v1/dev/refunds?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        setData((await res.json()) as RefundsResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId, statusFilter]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filteredRefunds = React.useMemo(() => {
    const raw = data?.refunds ?? [];
    return filterItemsByQuery(raw, search, "all", (rf) => [
      rf.id,
      rf.paymentIntentId,
      rf.providerRefundRef,
      rf.providerCode,
      rf.reason,
    ]);
  }, [data?.refunds, search]);

  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  const exportCsv = () => {
    const rows = filteredRefunds;
    downloadCsv(
      `yemenpay-refunds-${merchantId}.csv`,
      [
        "refund_id",
        "intent_id",
        "provider",
        "provider_refund_ref",
        "amount_minor",
        "currency",
        "status",
        "reason",
        "created_at",
      ],
      rows.map((r) => [
        r.id,
        r.paymentIntentId,
        r.providerCode,
        r.providerRefundRef ?? "",
        r.amountMinor,
        r.currency,
        r.status,
        r.reason,
        r.createdAt,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.refunds.heading}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t.refunds.subheading}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!filteredRefunds.length}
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
            <Link href="/refunds/new">
              <Plus className="h-4 w-4" />
              <span>{t.refunds.issueAction}</span>
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.refunds.totalRefunds}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums">
              {data?.metrics.totalCount ?? "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.refunds.succeeded}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#107c10] dark:text-[#54b054]">
              {data?.metrics.succeededCount ?? "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.refunds.unknownHolds}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#986f0b] dark:text-[#f7b955]">
              {data?.metrics.unknownCount ?? "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.refunds.failed}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#c50f1f] dark:text-[#f1707b]">
              {data?.metrics.failedCount ?? "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      {data && Object.keys(data.metrics.succeededByCurrency).length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {locale === "ar"
                ? "إجمالي الاستردادات الناجحة حسب العملة"
                : "Succeeded refunds by currency"}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-x-8 gap-y-2">
            {Object.entries(data.metrics.succeededByCurrency).map(
              ([currency, minor]) => (
                <p
                  key={currency}
                  className="font-mono text-xl font-semibold tabular-nums"
                >
                  {formatMinorAmount(minor, currency, locale)}
                </p>
              ),
            )}
          </CardContent>
        </Card>
      ) : null}

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.refunds.searchPlaceholder}
            className="ps-9"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            {REFUND_STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={
                  statusFilter === st
                    ? "whitespace-nowrap shrink-0 rounded-[4px] bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground min-h-[36px]"
                    : "whitespace-nowrap shrink-0 rounded-[4px] px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary min-h-[36px]"
                }
              >
                {st === "all" ? t.payments.allStatuses : statusLabel(st)}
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
        filteredRefunds.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredRefunds.map((rf) => (
              <Card
                key={rf.id}
                className="flex flex-col justify-between transition-shadow hover:shadow-[var(--fluent-shadow-4)]"
              >
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs font-medium text-muted-foreground truncate">
                        {rf.id}
                      </p>
                      <p className="mt-0.5 font-mono text-xs text-muted-foreground truncate">
                        {rf.providerRefundRef ?? "—"}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold ${statusTextClass(rf.status)}`}
                    >
                      {statusLabel(rf.status)}
                    </span>
                  </div>

                  <p className="font-display font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                    {formatMinorAmount(rf.amountMinor, rf.currency, locale)}
                  </p>

                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {rf.reason}
                  </p>

                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span className="font-mono">{rf.providerCode}</span>
                    <span className="font-mono tabular-nums">
                      {formatDateTime(rf.createdAt, locale)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
                  <Link
                    href={`/payments/${rf.paymentIntentId}`}
                    className="font-mono text-xs font-medium text-primary hover:underline"
                  >
                    {rf.paymentIntentId}
                  </Link>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/refunds/${rf.id}`}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{t.actions.viewDetails}</span>
                    </Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {loading ? "..." : t.refunds.empty}
            </CardContent>
          </Card>
        )
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {locale === "ar" ? "الاسترداد" : "Refund"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "طلب الدفع" : "Intent"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                  <TableHead>
                    {locale === "ar" ? "المزود" : "Provider"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>{locale === "ar" ? "السبب" : "Reason"}</TableHead>
                  <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRefunds.length ? (
                  filteredRefunds.map((rf) => (
                    <TableRow key={rf.id}>
                      <TableCell>
                        <p className="font-mono text-xs font-medium">{rf.id}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {rf.providerRefundRef ?? "—"}
                        </p>
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/payments/${rf.paymentIntentId}`}
                          className="font-mono text-xs font-medium text-primary hover:underline"
                        >
                          {rf.paymentIntentId}
                        </Link>
                      </TableCell>
                      <TableCell className="font-mono font-medium tabular-nums">
                        {formatMinorAmount(rf.amountMinor, rf.currency, locale)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {rf.providerCode}
                      </TableCell>
                      <TableCell
                        className={`text-sm font-medium ${statusTextClass(rf.status)}`}
                      >
                        {statusLabel(rf.status)}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                        {rf.reason}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(rf.createdAt, locale)}
                      </TableCell>
                      <TableCell className="text-end">
                        <Button variant="ghost" size="sm" asChild>
                          <Link href={`/refunds/${rf.id}`}>
                            {t.actions.viewDetails}
                          </Link>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : t.refunds.empty}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

export default function RefundsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-[8px] border border-border bg-card" />
      }
    >
      <RefundsContent />
    </React.Suspense>
  );
}
