"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Download, ExternalLink, FilePlus2, RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers";
import { ListGridToggle } from "@/components/view-toggle";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import {
  filterItemsByQuery,
  normalizeViewMode,
  type ViewMode,
} from "@/lib/view-mode";

interface EvidenceItem {
  id: string;
  disputeId: string;
  evidenceType: string;
  evidenceRef: string;
  description: string;
  submittedBy: string;
  createdAt: string;
}

interface DisputeRow {
  id: string;
  paymentIntentId: string;
  paymentAttemptId: string;
  merchantId: string;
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
  updatedAt: string;
  evidence: EvidenceItem[];
}

interface DisputeMetrics {
  totalCount: number;
  openCount: number;
  evidenceSubmittedCount: number;
  wonCount: number;
  lostCount: number;
  heldByCurrency: Record<string, number>;
}

const DISPUTE_STATUS_FILTERS = [
  "all",
  "open",
  "evidence_submitted",
  "won",
  "lost",
] as const;

const EVIDENCE_TYPES = [
  "transaction_receipt",
  "delivery_proof",
  "customer_communication",
  "service_record",
  "other",
] as const;

function DisputesContent() {
  const { merchantId, locale, t } = useApp();
  const searchParams = useSearchParams();
  const [disputes, setDisputes] = React.useState<DisputeRow[]>([]);
  const [metrics, setMetrics] = React.useState<DisputeMetrics>({
    totalCount: 0,
    openCount: 0,
    evidenceSubmittedCount: 0,
    wonCount: 0,
    lostCount: 0,
    heldByCurrency: {},
  });
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [search, setSearch] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );
  const [loading, setLoading] = React.useState(true);
  const [selected, setSelected] = React.useState<DisputeRow | null>(null);
  const [evidenceType, setEvidenceType] =
    React.useState<string>("delivery_proof");
  const [evidenceRef, setEvidenceRef] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ merchantId });
      if (statusFilter !== "all") qs.set("status", statusFilter);
      const res = await fetch(`/api/v1/dev/disputes?${qs.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setDisputes(data.disputes ?? []);
        if (data.metrics) setMetrics(data.metrics);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId, statusFilter]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const filteredDisputes = React.useMemo(() => {
    return filterItemsByQuery(disputes, search, "all", (d) => [
      d.id,
      d.paymentIntentId,
      d.providerDisputeRef,
      d.providerCode,
      d.reasonCode,
      d.reason,
    ]);
  }, [disputes, search]);

  const statusLabel = (s: string) =>
    t.status[s as keyof typeof t.status] ?? s.replaceAll("_", " ");

  const disputeTone = (s: string) => {
    if (s === "won") return statusTextClass("succeeded");
    if (s === "lost") return statusTextClass("failed");
    if (s === "open") return statusTextClass("unknown");
    return statusTextClass("pending");
  };

  const openEvidenceDialog = (row: DisputeRow) => {
    setSelected(row);
    setEvidenceType("delivery_proof");
    setEvidenceRef("");
    setDescription("");
  };

  const submitEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/v1/dev/disputes/${encodeURIComponent(selected.id)}/evidence`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            merchantId,
            evidenceType,
            evidenceRef: evidenceRef.trim(),
            description: description.trim(),
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.message ?? "Could not submit evidence");
        return;
      }
      toast.success(
        locale === "ar"
          ? "تم إرسال الدليل للمراجعة"
          : "Evidence submitted for review",
      );
      setSelected(null);
      await load();
    } finally {
      setSubmitting(false);
    }
  };

  const exportCsv = () => {
    downloadCsv(
      `yemenpay-disputes-${merchantId}.csv`,
      [
        "dispute_id",
        "payment_intent_id",
        "provider_ref",
        "reason_code",
        "amount_minor",
        "currency",
        "status",
        "response_due_at",
        "evidence_count",
      ],
      filteredDisputes.map((d) => [
        d.id,
        d.paymentIntentId,
        d.providerDisputeRef,
        d.reasonCode,
        d.amountMinor,
        d.currency,
        d.status,
        d.responseDueAt,
        d.evidence.length,
      ]),
    );
  };

  const heldEntries = Object.entries(metrics.heldByCurrency);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.disputes.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.disputes.subheading}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!filteredDisputes.length}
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
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.disputes.openCount}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#986f0b] dark:text-[#f7b955]">
              {metrics.openCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.disputes.evidenceSubmitted}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-foreground">
              {metrics.evidenceSubmittedCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.disputes.wonCount}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#107c10] dark:text-[#54b054]">
              {metrics.wonCount}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.disputes.lostCount}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#c50f1f] dark:text-[#f1707b]">
              {metrics.lostCount}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.disputes.heldTitle}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {heldEntries.length > 0 ? (
              <div className="flex flex-wrap gap-x-6 gap-y-1">
                {heldEntries.map(([curr, minor]) => (
                  <p
                    key={curr}
                    className="font-mono text-xl font-semibold tabular-nums text-[#986f0b] dark:text-[#f7b955]"
                  >
                    {formatMinorAmount(minor, curr, locale)}
                  </p>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                {locale === "ar"
                  ? "لا توجد مبالغ محتجزة حالياً"
                  : "No funds currently reserved in dispute holds"}
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="border-[#986f0b]/30 bg-[#fffdf5] dark:border-[#f7b955]/30 dark:bg-[#2b220d]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-[#7a5700] dark:text-[#f7b955]">
              {locale === "ar" ? "تنبيه التسوية" : "Settlement Hold Rule"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-[#7a5700] dark:text-[#f7b955]">
              {locale === "ar"
                ? "النزاعات النشطة تحجز المبالغ تلقائياً من رصيد المقاصة لمنع الإفراط في الصرف حتى يتم الفصل النهائي."
                : "Active wallet disputes hold funds from your clearing balance to prevent over-disbursement until final ruling."}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.disputes.searchPlaceholder}
            className="ps-9"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            {DISPUTE_STATUS_FILTERS.map((st) => (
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
        filteredDisputes.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredDisputes.map((d) => (
              <Card
                key={d.id}
                className="flex flex-col justify-between transition-shadow hover:shadow-[var(--fluent-shadow-4)]"
              >
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-muted-foreground truncate">
                        {d.id}
                      </p>
                      <p className="mt-0.5 font-medium text-xs text-foreground capitalize truncate">
                        {d.reasonCode.replaceAll("_", " ")}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold ${disputeTone(d.status)}`}
                    >
                      {statusLabel(d.status)}
                    </span>
                  </div>

                  <p className="font-display font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                    {formatMinorAmount(d.amountMinor, d.currency, locale)}
                  </p>

                  <p className="line-clamp-2 text-xs text-muted-foreground">
                    {d.reason}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground border-t border-border pt-2">
                    <div>
                      <p>{t.disputes.dueBy}</p>
                      <p className="font-mono text-[11px] tabular-nums text-foreground">
                        {formatDateTime(d.responseDueAt, locale)}
                      </p>
                    </div>
                    <div className="text-end">
                      <p>{t.disputes.evidenceTitle}</p>
                      <p className="font-mono text-[11px] tabular-nums text-foreground">
                        {d.evidence.length} {t.disputes.evidenceCount}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
                  <Link
                    href={`/payments/${encodeURIComponent(d.paymentIntentId)}`}
                    className="font-mono text-xs text-primary hover:underline"
                  >
                    {d.paymentIntentId}
                  </Link>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/disputes/${d.id}`}>
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>{t.actions.manage}</span>
                    </Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {loading ? "..." : t.disputes.empty}
            </CardContent>
          </Card>
        )
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t.disputes.historyTitle}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{locale === "ar" ? "النزاع" : "Dispute"}</TableHead>
                  <TableHead>{locale === "ar" ? "الدفعة" : "Payment"}</TableHead>
                  <TableHead>{locale === "ar" ? "السبب" : "Reason"}</TableHead>
                  <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>{locale === "ar" ? "الأدلة" : "Evidence"}</TableHead>
                  <TableHead>{t.disputes.dueBy}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredDisputes.length ? (
                  filteredDisputes.map((d) => {
                    const canSubmit =
                      d.status === "open" || d.status === "evidence_submitted";
                    return (
                      <TableRow key={d.id}>
                        <TableCell>
                          <p className="font-mono text-xs font-medium">{d.id}</p>
                          <p className="font-mono text-[11px] text-muted-foreground">
                            {d.providerDisputeRef}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Link
                            href={`/payments/${encodeURIComponent(d.paymentIntentId)}`}
                            className="font-mono text-xs text-primary hover:underline"
                          >
                            {d.paymentIntentId}
                          </Link>
                        </TableCell>
                        <TableCell className="max-w-xs">
                          <p className="text-xs font-medium capitalize">
                            {d.reasonCode.replaceAll("_", " ")}
                          </p>
                          <p className="text-[11px] text-muted-foreground truncate">
                            {d.reason}
                          </p>
                        </TableCell>
                        <TableCell className="font-mono font-medium tabular-nums">
                          {formatMinorAmount(d.amountMinor, d.currency, locale)}
                        </TableCell>
                        <TableCell
                          className={`text-xs font-medium ${disputeTone(d.status)}`}
                        >
                          {statusLabel(d.status)}
                        </TableCell>
                        <TableCell className="font-mono text-xs tabular-nums text-muted-foreground">
                          {d.evidence.length} {t.disputes.evidenceCount}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                          {formatDateTime(d.responseDueAt, locale)}
                        </TableCell>
                        <TableCell className="text-end">
                          <div className="inline-flex items-center gap-1.5 justify-end">
                            {canSubmit ? (
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() => openEvidenceDialog(d)}
                              >
                                <FilePlus2 className="h-3.5 w-3.5" />
                                <span>{t.disputes.submitEvidence}</span>
                              </Button>
                            ) : null}
                            <Button variant="ghost" size="sm" asChild>
                              <Link href={`/disputes/${d.id}`}>
                                {t.actions.manage}
                              </Link>
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : t.disputes.empty}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t.disputes.dialogTitle}</DialogTitle>
            <DialogDescription>{t.disputes.dialogDesc}</DialogDescription>
          </DialogHeader>
          {selected ? (
            <form onSubmit={submitEvidence} className="space-y-4">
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

              {selected.evidence.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    {locale === "ar"
                      ? "الأدلة السابقة"
                      : "Previously submitted evidence"}
                  </p>
                  <div className="max-h-32 overflow-y-auto space-y-1.5 rounded-[4px] border border-border p-2">
                    {selected.evidence.map((ev) => (
                      <div key={ev.id} className="text-xs">
                        <span className="font-mono font-medium">
                          {ev.evidenceRef}
                        </span>
                        <span className="text-muted-foreground">
                          {" "}
                          · {ev.evidenceType.replaceAll("_", " ")}
                        </span>
                        <p className="text-[11px] text-muted-foreground">
                          {ev.description}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="ev-type">{t.disputes.typeLabel}</Label>
                <select
                  id="ev-type"
                  value={evidenceType}
                  onChange={(e) => setEvidenceType(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  {EVIDENCE_TYPES.map((et) => (
                    <option key={et} value={et}>
                      {et.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ev-ref">{t.disputes.refLabel}</Label>
                <Input
                  id="ev-ref"
                  required
                  minLength={3}
                  maxLength={120}
                  value={evidenceRef}
                  onChange={(e) => setEvidenceRef(e.target.value)}
                  placeholder={t.disputes.refPlaceholder}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="ev-desc">{t.disputes.descLabel}</Label>
                <Textarea
                  id="ev-desc"
                  required
                  minLength={10}
                  maxLength={1000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t.disputes.descPlaceholder}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelected(null)}
                >
                  {t.actions.close}
                </Button>
                <Button
                  type="submit"
                  disabled={
                    submitting ||
                    evidenceRef.trim().length < 3 ||
                    description.trim().length < 10
                  }
                >
                  {t.disputes.submitEvidence}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function DisputesPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-[8px] border border-border bg-card" />
      }
    >
      <DisputesContent />
    </React.Suspense>
  );
}
