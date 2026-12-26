"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, RefreshCw, Search } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { ListGridToggle } from "@/components/view-toggle";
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
import { Textarea } from "@/components/ui/textarea";
import {
  downloadCsv,
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";
import { filterItemsByQuery, type ViewMode } from "@/lib/view-mode";

interface AdminRefundRow {
  id: string;
  paymentIntentId: string;
  paymentAttemptId: string;
  merchantId: string;
  merchantName: string;
  providerCode: string;
  amountMinor: number;
  intentAmountMinor: number;
  currency: string;
  status: string;
  reason: string;
  providerRefundRef: string | null;
  createdAt: string;
  updatedAt: string;
}

const STATUS_FILTERS = ["all", "unknown", "pending", "succeeded", "failed"] as const;

export default function AdminRefundsPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [refunds, setRefunds] = React.useState<AdminRefundRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [viewMode, setViewMode] = React.useState<ViewMode>("list");

  const [selected, setSelected] = React.useState<AdminRefundRow | null>(null);
  const [resolution, setResolution] = React.useState<"succeeded" | "failed">(
    "succeeded",
  );
  const [reason, setReason] = React.useState("");
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ refunds: AdminRefundRow[] }>(
        "/api/v1/dev/admin/refunds",
      );
      setRefunds(res.refunds ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filteredRefunds = React.useMemo(() => {
    let rows = refunds;
    if (statusFilter !== "all") {
      rows = rows.filter((r) => r.status === statusFilter);
    }
    return filterItemsByQuery(rows, search, (r) => [
      r.id,
      r.merchantName,
      r.paymentIntentId,
      r.providerCode,
      r.providerRefundRef,
      r.reason,
      r.status,
    ]);
  }, [refunds, search, statusFilter]);

  async function handleReconcile(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/dev/admin/refunds/${selected.id}/reconcile`, {
        method: "POST",
        body: JSON.stringify({ resolution, reason }),
      });
      toast.success(`${selected.id} → ${resolution}`);
      setSelected(null);
      setReason("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      "yemenpay-admin-refunds.csv",
      [
        "refund_id",
        "merchant",
        "intent_id",
        "provider",
        "amount_minor",
        "currency",
        "status",
        "reason",
        "created_at",
      ],
      filteredRefunds.map((r) => [
        r.id,
        r.merchantName,
        r.paymentIntentId,
        r.providerCode,
        r.amountMinor,
        r.currency,
        r.status,
        r.reason,
        r.createdAt,
      ]),
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.refunds.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.refunds.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ListGridToggle
            value={viewMode}
            onChange={setViewMode}
            listLabel={t.common.listView}
            gridLabel={t.common.gridView}
          />
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!filteredRefunds.length}
          >
            <Download className="h-4 w-4" />
            <span>CSV</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>{t.common.refresh}</span>
          </Button>
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] px-4 py-3 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <p>{t.refunds.safetyNote}</p>
      </div>

      {/* Search and Status Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={locale === "ar" ? "ابحث بالمعرف، التاجر، أو المزود..." : "Search refund ID, merchant, intent, or provider..."}
            className="ps-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {STATUS_FILTERS.map((s) => {
            const active = statusFilter === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => setStatusFilter(s)}
                className={`rounded-[4px] px-2.5 py-1 text-xs font-medium transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground font-semibold"
                    : "text-muted-foreground hover:bg-muted"
                }`}
              >
                {s === "all" ? (locale === "ar" ? "الكل" : "All") : s}
              </button>
            );
          })}
        </div>
      </div>

      {viewMode === "list" ? (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {locale === "ar" ? "الاسترداد" : "Refund"}
                  </TableHead>
                  <TableHead>{t.merchants.name}</TableHead>
                  <TableHead>{locale === "ar" ? "الطلب" : "Intent"}</TableHead>
                  <TableHead>{t.operations.provider}</TableHead>
                  <TableHead>{t.operations.amount}</TableHead>
                  <TableHead>{t.operations.status}</TableHead>
                  <TableHead>{t.audit.reason}</TableHead>
                  <TableHead>{t.audit.time}</TableHead>
                  <TableHead className="text-end">
                    {t.operations.actions}
                  </TableHead>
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
                      <TableCell className="text-xs font-medium">
                        {rf.merchantName}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {rf.paymentIntentId}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {rf.providerCode}
                      </TableCell>
                      <TableCell className="font-mono font-medium tabular-nums">
                        {formatMinorAmount(rf.amountMinor, rf.currency, locale)}
                      </TableCell>
                      <TableCell
                        className={`text-xs font-medium capitalize ${statusTextClass(rf.status)}`}
                      >
                        {rf.status}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                        {rf.reason}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(rf.createdAt, locale)}
                      </TableCell>
                      <TableCell className="text-end">
                        {["unknown", "pending"].includes(rf.status) ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setSelected(rf);
                              setResolution("succeeded");
                              setReason("");
                            }}
                          >
                            {t.operations.reconcile}
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? t.common.loading : t.refunds.empty}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredRefunds.length ? (
            filteredRefunds.map((rf) => (
              <div
                key={rf.id}
                className="flex flex-col justify-between rounded-[4px] border border-border bg-card p-4 shadow-sm hover:border-primary/50 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-mono text-xs font-semibold text-foreground">
                        {rf.id}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {rf.merchantName}
                      </p>
                    </div>
                    <span
                      className={`rounded-[3px] border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusTextClass(
                        rf.status,
                      )}`}
                    >
                      {rf.status}
                    </span>
                  </div>

                  <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                    <div className="flex justify-between items-baseline">
                      <span className="text-muted-foreground">{t.operations.amount}:</span>
                      <span className="font-mono text-base font-bold tabular-nums text-foreground">
                        {formatMinorAmount(rf.amountMinor, rf.currency, locale)}
                      </span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>{t.operations.provider}:</span>
                      <span className="font-mono font-medium text-foreground">{rf.providerCode}</span>
                    </div>
                    <div className="flex justify-between text-muted-foreground">
                      <span>{locale === "ar" ? "الطلب" : "Intent"}:</span>
                      <span className="font-mono truncate max-w-[150px]">{rf.paymentIntentId}</span>
                    </div>
                    <p className="text-[11px] text-muted-foreground line-clamp-2 pt-1">
                      {rf.reason}
                    </p>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
                  <span className="font-mono">{formatDateTime(rf.createdAt, locale)}</span>
                  {["unknown", "pending"].includes(rf.status) ? (
                    <Button
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => {
                        setSelected(rf);
                        setResolution("succeeded");
                        setReason("");
                      }}
                    >
                      {t.operations.reconcile}
                    </Button>
                  ) : null}
                </div>
              </div>
            ))
          ) : (
            <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
              {loading ? t.common.loading : t.refunds.empty}
            </div>
          )}
        </div>
      )}

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.refunds.reconcileTitle}</DialogTitle>
            <DialogDescription>{t.refunds.reconcileDesc}</DialogDescription>
          </DialogHeader>
          {selected ? (
            <form onSubmit={handleReconcile} className="space-y-4">
              <div className="rounded-[4px] border border-border bg-secondary/45 p-3 text-xs space-y-1">
                <p className="font-mono font-medium">
                  {selected.id} · {selected.merchantName}
                </p>
                <p className="font-mono tabular-nums text-muted-foreground">
                  {formatMinorAmount(
                    selected.amountMinor,
                    selected.currency,
                    locale,
                  )}{" "}
                  · {selected.paymentIntentId}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-resolution">
                  {t.operations.resolutionLabel}
                </Label>
                <select
                  id="rf-resolution"
                  value={resolution}
                  onChange={(e) =>
                    setResolution(e.target.value as "succeeded" | "failed")
                  }
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="succeeded">{t.refunds.markSucceeded}</option>
                  <option value="failed">{t.refunds.markFailed}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="rf-reason">{t.refunds.reasonLabel}</Label>
                <Textarea
                  id="rf-reason"
                  required
                  minLength={12}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t.refunds.reasonPlaceholder}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelected(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={saving || reason.trim().length < 12}
                >
                  {t.refunds.confirm}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
