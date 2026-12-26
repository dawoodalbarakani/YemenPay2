"use client";

import * as React from "react";
import { toast } from "sonner";
import { AlertTriangle, Download, Gavel, Plus, RefreshCw, Search } from "lucide-react";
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
  humanizeCode,
  statusTextClass,
} from "@/lib/utils";
import { filterItemsByQuery, type ViewMode } from "@/lib/view-mode";

interface EvidenceItem {
  id: string;
  evidenceType: string;
  evidenceRef: string;
  description: string;
  submittedBy: string;
  createdAt: string;
}

interface AdminDisputeRow {
  id: string;
  paymentIntentId: string;
  paymentAttemptId: string;
  merchantId: string;
  merchantName: string;
  providerCode: string;
  providerDisputeRef: string;
  amountMinor: number;
  currency: string;
  reasonCode: string;
  reason: string;
  status: string;
  responseDueAt: string;
  resolutionNote: string | null;
  resolvedAt: string | null;
  createdAt: string;
  evidence: EvidenceItem[];
}

const REASON_CODES = [
  "not_received",
  "unauthorized",
  "duplicate",
  "not_as_described",
  "incorrect_amount",
  "other",
] as const;

const DISPUTE_STATUS_FILTERS = [
  "all",
  "open",
  "evidence_submitted",
  "won",
  "lost",
] as const;

export default function AdminDisputesPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [disputes, setDisputes] = React.useState<AdminDisputeRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [viewMode, setViewMode] = React.useState<ViewMode>("list");

  const [openModal, setOpenModal] = React.useState(false);
  const [paymentIntentId, setPaymentIntentId] = React.useState("");
  const [amountMinor, setAmountMinor] = React.useState("");
  const [reasonCode, setReasonCode] = React.useState<string>("not_received");
  const [responseDays, setResponseDays] = React.useState("7");
  const [reason, setReason] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const [selected, setSelected] = React.useState<AdminDisputeRow | null>(null);
  const [outcome, setOutcome] = React.useState<"won" | "lost">("won");
  const [rationale, setRationale] = React.useState("");
  const [resolving, setResolving] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{ disputes: AdminDisputeRow[] }>(
        "/api/v1/dev/admin/disputes",
      );
      setDisputes(res.disputes ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filteredDisputes = React.useMemo(() => {
    let rows = disputes;
    if (statusFilter !== "all") {
      rows = rows.filter((d) => d.status === statusFilter);
    }
    return filterItemsByQuery(rows, search, (d) => [
      d.id,
      d.merchantName,
      d.paymentIntentId,
      d.providerDisputeRef,
      d.reasonCode,
      d.reason,
      d.status,
    ]);
  }, [disputes, search, statusFilter]);

  const handleOpenDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmt = Number(amountMinor);
    if (!Number.isSafeInteger(parsedAmt) || parsedAmt <= 0) {
      toast.error("Amount must be a positive integer in minor units");
      return;
    }
    setCreating(true);
    try {
      await apiFetch("/api/v1/dev/admin/disputes", {
        method: "POST",
        body: JSON.stringify({
          paymentIntentId: paymentIntentId.trim(),
          amountMinor: parsedAmt,
          reasonCode,
          responseDays: Number(responseDays) || 7,
          reason: reason.trim(),
        }),
      });
      toast.success(
        locale === "ar" ? "تم فتح النزاع التجريبي" : "Sandbox dispute opened",
      );
      setOpenModal(false);
      setPaymentIntentId("");
      setAmountMinor("");
      setReason("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setCreating(false);
    }
  };

  const handleResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setResolving(true);
    try {
      await apiFetch(
        `/api/v1/dev/admin/disputes/${encodeURIComponent(selected.id)}/resolve`,
        {
          method: "POST",
          body: JSON.stringify({
            outcome,
            rationale: rationale.trim(),
          }),
        },
      );
      toast.success(
        locale === "ar"
          ? "تم حسم النزاع وتسجيل التدقيق"
          : `Dispute resolved as ${outcome}`,
      );
      setSelected(null);
      setRationale("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setResolving(false);
    }
  };

  const exportCsv = () => {
    downloadCsv(
      "yemenpay-admin-disputes.csv",
      [
        "dispute_id",
        "merchant_id",
        "payment_intent_id",
        "provider_ref",
        "reason_code",
        "amount_minor",
        "currency",
        "status",
        "evidence_count",
        "response_due_at",
      ],
      filteredDisputes.map((d) => [
        d.id,
        d.merchantId,
        d.paymentIntentId,
        d.providerDisputeRef,
        d.reasonCode,
        d.amountMinor,
        d.currency,
        d.status,
        d.evidence.length,
        d.responseDueAt,
      ]),
    );
  };

  const disputeTone = (s: string) => {
    if (s === "won") return statusTextClass("succeeded");
    if (s === "lost") return statusTextClass("failed");
    if (s === "open") return statusTextClass("unknown");
    return statusTextClass("pending");
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.disputes.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground max-w-2xl">
            {t.disputes.subtitle}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setOpenModal(true)} className="gap-1.5">
            <Plus className="h-4 w-4" />
            <span>{t.disputes.openAction}</span>
          </Button>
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
            disabled={!filteredDisputes.length}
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

      <div className="flex items-start gap-2.5 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] p-3 text-xs text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span>{t.disputes.safetyNote}</span>
      </div>

      {/* Search and Status Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={locale === "ar" ? "ابحث برقم النزاع، التاجر، أو الطلب..." : "Search dispute ID, merchant, payment, or reason..."}
            className="ps-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {DISPUTE_STATUS_FILTERS.map((s) => {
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
                {s === "all" ? (locale === "ar" ? "الكل" : "All") : humanizeCode(s)}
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
                  <TableHead>Dispute</TableHead>
                  <TableHead>Merchant</TableHead>
                  <TableHead>Payment</TableHead>
                  <TableHead>Reason</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Evidence</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Due</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDisputes.length ? (
                  filteredDisputes.map((d) => {
                    const openState =
                      d.status === "open" || d.status === "evidence_submitted";
                    return (
                      <TableRow key={d.id}>
                        <TableCell>
                          <p className="font-mono text-xs font-medium">{d.id}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {d.providerDisputeRef}
                          </p>
                        </TableCell>
                        <TableCell className="text-xs">
                          {d.merchantName}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {d.paymentIntentId}
                        </TableCell>
                        <TableCell className="max-w-xs">
                          <p className="text-xs font-medium">
                            {humanizeCode(d.reasonCode)}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {d.reason}
                          </p>
                        </TableCell>
                        <TableCell className="font-mono font-medium tabular-nums">
                          {formatMinorAmount(d.amountMinor, d.currency, locale)}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">
                          {d.evidence.length}
                        </TableCell>
                        <TableCell
                          className={`text-xs font-medium ${disputeTone(d.status)}`}
                        >
                          {humanizeCode(d.status)}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(d.responseDueAt, locale)}
                        </TableCell>
                        <TableCell className="text-end">
                          {openState ? (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setSelected(d);
                                setOutcome("won");
                                setRationale("");
                              }}
                              className="gap-1 text-xs"
                            >
                              <Gavel className="h-3.5 w-3.5" />
                              <span>{t.disputes.resolveAction}</span>
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              —
                            </span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? t.common.loading : t.disputes.empty}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filteredDisputes.length ? (
            filteredDisputes.map((d) => {
              const openState =
                d.status === "open" || d.status === "evidence_submitted";
              return (
                <div
                  key={d.id}
                  className="flex flex-col justify-between rounded-[4px] border border-border bg-card p-4 shadow-sm hover:border-primary/50 transition-colors"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-mono text-xs font-semibold text-foreground">
                          {d.id}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {d.merchantName}
                        </p>
                      </div>
                      <span
                        className={`rounded-[3px] border px-2 py-0.5 text-[11px] font-semibold capitalize ${disputeTone(
                          d.status,
                        )}`}
                      >
                        {humanizeCode(d.status)}
                      </span>
                    </div>

                    <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                      <div className="flex justify-between items-baseline">
                        <span className="text-muted-foreground">{t.operations.amount}:</span>
                        <span className="font-mono text-base font-bold tabular-nums text-[#c50f1f] dark:text-[#f1707b]">
                          {formatMinorAmount(d.amountMinor, d.currency, locale)}
                        </span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>{t.disputes.reasonCodeLabel}:</span>
                        <span className="font-medium text-foreground">{humanizeCode(d.reasonCode)}</span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>{locale === "ar" ? "الطلب" : "Intent"}:</span>
                        <span className="font-mono truncate max-w-[150px]">{d.paymentIntentId}</span>
                      </div>
                      <div className="flex justify-between text-muted-foreground">
                        <span>{locale === "ar" ? "الأدلة" : "Evidence"}:</span>
                        <span className="font-mono">{d.evidence.length} {locale === "ar" ? "مستندات" : "items"}</span>
                      </div>
                      <p className="text-[11px] text-muted-foreground line-clamp-2 pt-1">
                        {d.reason}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
                    <span className="font-mono">Due: {formatDateTime(d.responseDueAt, locale)}</span>
                    {openState ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="h-7 gap-1 text-xs"
                        onClick={() => {
                          setSelected(d);
                          setOutcome("won");
                          setRationale("");
                        }}
                      >
                        <Gavel className="h-3 w-3" />
                        <span>{t.disputes.resolveAction}</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              );
            })
          ) : (
            <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
              {loading ? t.common.loading : t.disputes.empty}
            </div>
          )}
        </div>
      )}

      {/* Open Sandbox Dispute Modal */}
      <Dialog open={openModal} onOpenChange={setOpenModal}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.disputes.openTitle}</DialogTitle>
            <DialogDescription>{t.disputes.openDesc}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleOpenDispute} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="dsp-pi">{t.disputes.paymentIdLabel}</Label>
              <Input
                id="dsp-pi"
                value={paymentIntentId}
                onChange={(e) => setPaymentIntentId(e.target.value)}
                placeholder="pi_seed_01"
                required
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="dsp-amt">{t.disputes.amountLabel}</Label>
                <Input
                  id="dsp-amt"
                  type="number"
                  min={1}
                  step={1}
                  value={amountMinor}
                  onChange={(e) => setAmountMinor(e.target.value)}
                  placeholder="100000"
                  required
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="dsp-days">{t.disputes.responseDaysLabel}</Label>
                <Input
                  id="dsp-days"
                  type="number"
                  min={1}
                  max={30}
                  step={1}
                  value={responseDays}
                  onChange={(e) => setResponseDays(e.target.value)}
                  required
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dsp-code">{t.disputes.reasonCodeLabel}</Label>
              <select
                id="dsp-code"
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value)}
                className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
              >
                {REASON_CODES.map((code) => (
                  <option key={code} value={code}>
                    {humanizeCode(code)}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="dsp-reason">{t.disputes.reasonLabel}</Label>
              <Textarea
                id="dsp-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                minLength={8}
                maxLength={500}
                rows={3}
                required
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpenModal(false)}
              >
                {t.merchants.cancel}
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? t.common.loading : t.disputes.openAction}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Resolve Dispute Modal */}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.disputes.resolveTitle}</DialogTitle>
            <DialogDescription>{t.disputes.resolveDesc}</DialogDescription>
          </DialogHeader>
          {selected ? (
            <form onSubmit={handleResolve} className="space-y-4">
              <div className="rounded-[4px] border border-border bg-muted/40 p-3 text-xs space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="font-mono font-medium">{selected.id}</span>
                  <span className="font-mono tabular-nums">
                    {formatMinorAmount(
                      selected.amountMinor,
                      selected.currency,
                      locale,
                    )}
                  </span>
                </div>
                <p className="text-muted-foreground">{selected.reason}</p>
              </div>

              <div className="space-y-1.5">
                <p className="text-xs font-medium text-muted-foreground">
                  Evidence ({selected.evidence.length})
                </p>
                {selected.evidence.length ? (
                  <div className="max-h-36 overflow-y-auto space-y-1.5 rounded-[4px] border border-border p-2">
                    {selected.evidence.map((ev) => (
                      <div key={ev.id} className="text-xs">
                        <span className="font-mono font-medium">
                          {ev.evidenceRef}
                        </span>
                        <span className="text-muted-foreground">
                          {" "}
                          · {humanizeCode(ev.evidenceType)}
                        </span>
                        <p className="text-[11px] text-muted-foreground">
                          {ev.description}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    No merchant evidence submitted yet.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="dsp-outcome">{t.disputes.outcomeLabel}</Label>
                <select
                  id="dsp-outcome"
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value as "won" | "lost")}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="won">{t.disputes.markWon}</option>
                  <option value="lost">{t.disputes.markLost}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="dsp-rationale">
                  {t.disputes.rationaleLabel}
                </Label>
                <Textarea
                  id="dsp-rationale"
                  value={rationale}
                  onChange={(e) => setRationale(e.target.value)}
                  placeholder={t.disputes.rationalePlaceholder}
                  minLength={12}
                  maxLength={500}
                  rows={3}
                  required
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
                <Button type="submit" disabled={resolving}>
                  {resolving ? t.common.loading : t.disputes.confirm}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
