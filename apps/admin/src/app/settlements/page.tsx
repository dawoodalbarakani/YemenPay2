"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  Download,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
} from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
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
  humanizeCode,
  statusTextClass,
} from "@/lib/utils";
import { filterItemsByQuery, type ViewMode } from "@/lib/view-mode";

const BATCH_STATUS_FILTERS = ["all", "pending", "settled", "failed"] as const;

interface BalanceRow {
  merchantId: string;
  merchantName: string;
  currency: string;
  grossSucceededMinor: number;
  succeededPaymentCount: number;
  refundedMinor: number;
  reservedRefundMinor: number;
  unknownRefundCount: number;
  disputedHoldMinor: number;
  chargebackLossMinor: number;
  openDisputeCount: number;
  batchedMinor: number;
  settledMinor: number;
  availableMinor: number;
}

interface BatchRow {
  id: string;
  merchantId: string;
  merchantName: string;
  currency: string;
  grossAmountMinor: number;
  refundAmountMinor: number;
  netAmountMinor: number;
  paymentCount: number;
  status: string;
  destinationLabel: string;
  settlementRef: string | null;
  notes: string | null;
  createdAt: string;
  settledAt: string | null;
}

interface PayoutAccountRow {
  id: string;
  merchantId: string;
  merchantName: string;
  railCode: string;
  accountLabel: string;
  beneficiaryName: string;
  accountMasked: string;
  currency: string;
  isDefault: number;
  status: string;
  createdAt: string;
}

export default function AdminSettlementsPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [balances, setBalances] = useState<BalanceRow[]>([]);
  const [batches, setBatches] = useState<BatchRow[]>([]);
  const [payoutAccounts, setPayoutAccounts] = useState<PayoutAccountRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [batchSearch, setBatchSearch] = useState("");
  const [batchStatusFilter, setBatchStatusFilter] = useState<string>("all");
  const [batchViewMode, setBatchViewMode] = useState<ViewMode>("list");

  const [accountSearch, setAccountSearch] = useState("");
  const [accountViewMode, setAccountViewMode] = useState<ViewMode>("list");

  const filteredBatches = useMemo(() => {
    let rows = batches;
    if (batchStatusFilter !== "all") {
      rows = rows.filter((b) => b.status === batchStatusFilter);
    }
    return filterItemsByQuery(rows, batchSearch, (b) => [
      b.id,
      b.merchantName,
      b.destinationLabel,
      b.settlementRef,
      b.currency,
      b.status,
    ]);
  }, [batches, batchSearch, batchStatusFilter]);

  const filteredAccounts = useMemo(() => {
    return filterItemsByQuery(payoutAccounts, accountSearch, (a) => [
      a.accountLabel,
      a.merchantName,
      a.beneficiaryName,
      a.railCode,
      a.accountMasked,
      a.currency,
      a.status,
    ]);
  }, [payoutAccounts, accountSearch]);

  const [createTarget, setCreateTarget] = useState<BalanceRow | null>(null);
  const [selectedPayoutAccountId, setSelectedPayoutAccountId] = useState("");
  const [destinationLabel, setDestinationLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [creating, setCreating] = useState(false);

  const [settleTarget, setSettleTarget] = useState<BatchRow | null>(null);
  const [settlementRef, setSettlementRef] = useState("");
  const [settleNotes, setSettleNotes] = useState("");
  const [settling, setSettling] = useState(false);

  const [accountTarget, setAccountTarget] = useState<PayoutAccountRow | null>(
    null,
  );
  const [accountNextStatus, setAccountNextStatus] = useState<
    "verified" | "suspended"
  >("verified");
  const [accountReason, setAccountReason] = useState("");
  const [updatingAccount, setUpdatingAccount] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        balances: BalanceRow[];
        batches: BatchRow[];
        payoutAccounts?: PayoutAccountRow[];
      }>("/api/v1/dev/admin/settlements");
      setBalances(res.balances ?? []);
      setBatches(res.batches ?? []);
      setPayoutAccounts(res.payoutAccounts ?? []);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateBatch(e: React.FormEvent) {
    e.preventDefault();
    if (!createTarget) return;
    setCreating(true);
    try {
      await apiFetch("/api/v1/dev/admin/settlements", {
        method: "POST",
        body: JSON.stringify({
          merchantId: createTarget.merchantId,
          currency: createTarget.currency,
          payoutAccountId: selectedPayoutAccountId || undefined,
          destinationLabel: selectedPayoutAccountId
            ? undefined
            : destinationLabel,
          notes,
        }),
      });
      toast.success(
        `${createTarget.merchantName} (${createTarget.currency}) batch created`,
      );
      setCreateTarget(null);
      setSelectedPayoutAccountId("");
      setDestinationLabel("");
      setNotes("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setCreating(false);
    }
  }

  async function handleUpdateAccountStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!accountTarget) return;
    setUpdatingAccount(true);
    try {
      await apiFetch(
        `/api/v1/dev/admin/payout-accounts/${encodeURIComponent(accountTarget.id)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({
            status: accountNextStatus,
            reason: accountReason.trim(),
          }),
        },
      );
      toast.success(`${accountTarget.accountLabel} → ${accountNextStatus}`);
      setAccountTarget(null);
      setAccountReason("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setUpdatingAccount(false);
    }
  }

  async function handleSettle(e: React.FormEvent) {
    e.preventDefault();
    if (!settleTarget) return;
    setSettling(true);
    try {
      await apiFetch(
        `/api/v1/dev/admin/settlements/${settleTarget.id}/settle`,
        {
          method: "POST",
          body: JSON.stringify({
            settlementRef,
            notes: settleNotes,
          }),
        },
      );
      toast.success(`${settleTarget.id} settled (${settlementRef})`);
      setSettleTarget(null);
      setSettlementRef("");
      setSettleNotes("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSettling(false);
    }
  }

  function exportCsv() {
    downloadCsv(
      "yemenpay-admin-settlements.csv",
      [
        "batch_id",
        "merchant",
        "currency",
        "net_amount_minor",
        "status",
        "destination",
        "settlement_ref",
        "created_at",
        "settled_at",
      ],
      filteredBatches.map((b) => [
        b.id,
        b.merchantName,
        b.currency,
        b.netAmountMinor,
        b.status,
        b.destinationLabel,
        b.settlementRef ?? "",
        b.createdAt,
        b.settledAt ?? "",
      ]),
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.settlements.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.settlements.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!batches.length}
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

      <Card>
        <CardHeader>
          <CardTitle>{t.settlements.balancesTitle}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.merchants.name}</TableHead>
                <TableHead>{locale === "ar" ? "العملة" : "Currency"}</TableHead>
                <TableHead className="text-end">
                  {locale === "ar" ? "الإجمالي" : "Gross"}
                </TableHead>
                <TableHead className="text-end">
                  {locale === "ar" ? "الاستردادات" : "Refunds / Holds"}
                </TableHead>
                <TableHead className="text-end">
                  {t.settlements.disputesHold}
                </TableHead>
                <TableHead className="text-end">
                  {locale === "ar" ? "المسوّى" : "Settled / Batched"}
                </TableHead>
                <TableHead className="text-end">
                  {locale === "ar" ? "المتاح" : "Available"}
                </TableHead>
                <TableHead className="text-end">
                  {t.operations.actions}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {balances.length ? (
                balances.map((bal) => (
                  <TableRow key={`${bal.merchantId}-${bal.currency}`}>
                    <TableCell className="text-sm font-medium">
                      {bal.merchantName}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {bal.currency}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums text-xs">
                      {formatMinorAmount(
                        bal.grossSucceededMinor,
                        bal.currency,
                        locale,
                      )}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums text-xs text-[#c50f1f] dark:text-[#f1707b]">
                      {formatMinorAmount(
                        bal.reservedRefundMinor,
                        bal.currency,
                        locale,
                      )}
                      {bal.unknownRefundCount > 0
                        ? ` (${bal.unknownRefundCount} unknown)`
                        : ""}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums text-xs text-[#c50f1f] dark:text-[#f1707b]">
                      {formatMinorAmount(
                        (bal.disputedHoldMinor ?? 0) +
                          (bal.chargebackLossMinor ?? 0),
                        bal.currency,
                        locale,
                      )}
                      {bal.openDisputeCount > 0
                        ? ` (${bal.openDisputeCount} open)`
                        : ""}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums text-xs text-muted-foreground">
                      {formatMinorAmount(
                        bal.settledMinor + bal.batchedMinor,
                        bal.currency,
                        locale,
                      )}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums font-semibold text-primary">
                      {formatMinorAmount(
                        bal.availableMinor,
                        bal.currency,
                        locale,
                      )}
                    </TableCell>
                    <TableCell className="text-end">
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={
                          bal.availableMinor <= 0 || bal.unknownRefundCount > 0
                        }
                        onClick={() => {
                          setCreateTarget(bal);
                          const verified = payoutAccounts.filter(
                            (a) =>
                              a.merchantId === bal.merchantId &&
                              a.currency === bal.currency &&
                              a.status === "verified",
                          );
                          const def =
                            verified.find((a) => a.isDefault) ?? verified[0];
                          setSelectedPayoutAccountId(def ? def.id : "");
                          setDestinationLabel(
                            def
                              ? def.accountLabel
                              : `Kuraimi Corporate (${bal.currency}) — Sandbox`,
                          );
                          setNotes("");
                        }}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t.settlements.generateBatch}</span>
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
                    {loading ? t.common.loading : t.settlements.emptyBalances}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Payout Batches Section */}
      <Card>
        <CardHeader className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>{t.settlements.batchesTitle}</CardTitle>
            <ListGridToggle
              value={batchViewMode}
              onChange={setBatchViewMode}
              listLabel={t.common.listView}
              gridLabel={t.common.gridView}
            />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={batchSearch}
                onChange={(e) => setBatchSearch(e.target.value)}
                placeholder={locale === "ar" ? "ابحث بالدفعة، التاجر، الوجهة، أو المرجع..." : "Search batch ID, merchant, destination, or ref..."}
                className="ps-9"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {BATCH_STATUS_FILTERS.map((s) => {
                const active = batchStatusFilter === s;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setBatchStatusFilter(s)}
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
        </CardHeader>

        <CardContent className={batchViewMode === "list" ? "p-0" : "p-4"}>
          {batchViewMode === "list" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{locale === "ar" ? "الدفعة" : "Batch"}</TableHead>
                  <TableHead>{t.merchants.name}</TableHead>
                  <TableHead>
                    {locale === "ar" ? "الوجهة" : "Destination"}
                  </TableHead>
                  <TableHead className="text-end">
                    {locale === "ar" ? "الصافي" : "Net Amount"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "المرجع" : "Ref"}</TableHead>
                  <TableHead>{t.operations.status}</TableHead>
                  <TableHead>{t.audit.time}</TableHead>
                  <TableHead className="text-end">
                    {t.operations.actions}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredBatches.length ? (
                  filteredBatches.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="font-mono text-xs font-medium">
                        {b.id}
                      </TableCell>
                      <TableCell className="text-xs font-medium">
                        {b.merchantName}
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                        {b.destinationLabel}
                      </TableCell>
                      <TableCell className="text-end font-mono font-medium tabular-nums">
                        {formatMinorAmount(b.netAmountMinor, b.currency, locale)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {b.settlementRef ?? "—"}
                      </TableCell>
                      <TableCell
                        className={`text-xs font-medium capitalize ${statusTextClass(
                          b.status === "settled" ? "succeeded" : b.status,
                        )}`}
                      >
                        {b.status}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(b.settledAt ?? b.createdAt, locale)}
                      </TableCell>
                      <TableCell className="text-end">
                        {b.status === "pending" ? (
                          <Button
                            size="sm"
                            onClick={() => {
                              setSettleTarget(b);
                              setSettlementRef("");
                              setSettleNotes("");
                            }}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>{t.settlements.markSettled}</span>
                          </Button>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={8}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? t.common.loading : t.settlements.emptyBatches}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredBatches.length ? (
                filteredBatches.map((b) => (
                  <div
                    key={b.id}
                    className="flex flex-col justify-between rounded-[4px] border border-border bg-card p-4 shadow-sm hover:border-primary/50 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-mono text-xs font-semibold text-foreground">
                            {b.id}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {b.merchantName}
                          </p>
                        </div>
                        <span
                          className={`rounded-[3px] border px-2 py-0.5 text-[11px] font-semibold capitalize ${statusTextClass(
                            b.status === "settled" ? "succeeded" : b.status,
                          )}`}
                        >
                          {b.status}
                        </span>
                      </div>

                      <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                        <div className="flex justify-between items-baseline">
                          <span className="text-muted-foreground">{locale === "ar" ? "المبلغ الصافي" : "Net Payout"}:</span>
                          <span className="font-mono text-base font-bold tabular-nums text-foreground">
                            {formatMinorAmount(b.netAmountMinor, b.currency, locale)}
                          </span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                          <span>{locale === "ar" ? "الوجهة" : "Destination"}:</span>
                          <span className="font-medium text-foreground truncate max-w-[150px]">{b.destinationLabel}</span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                          <span>{locale === "ar" ? "المرجع" : "Ref"}:</span>
                          <span className="font-mono">{b.settlementRef ?? "—"}</span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                          <span>{locale === "ar" ? "العمليات" : "Payments"}:</span>
                          <span className="font-mono">{b.paymentCount}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
                      <span className="font-mono">
                        {formatDateTime(b.settledAt ?? b.createdAt, locale)}
                      </span>
                      {b.status === "pending" ? (
                        <Button
                          size="sm"
                          className="h-7 text-xs gap-1"
                          onClick={() => {
                            setSettleTarget(b);
                            setSettlementRef("");
                            setSettleNotes("");
                          }}
                        >
                          <CheckCircle2 className="h-3 w-3" />
                          <span>{t.settlements.markSettled}</span>
                        </Button>
                      ) : null}
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
                  {loading ? t.common.loading : t.settlements.emptyBatches}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payout Destinations Section */}
      <Card>
        <CardHeader className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>{t.settlements.payoutAccountsTitle}</CardTitle>
            <ListGridToggle
              value={accountViewMode}
              onChange={setAccountViewMode}
              listLabel={t.common.listView}
              gridLabel={t.common.gridView}
            />
          </div>

          <div className="relative max-w-md">
            <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={accountSearch}
              onChange={(e) => setAccountSearch(e.target.value)}
              placeholder={locale === "ar" ? "ابحث بتسمية الحساب، التاجر، أو المستفيد..." : "Search destination, merchant, or beneficiary..."}
              className="ps-9"
            />
          </div>
        </CardHeader>

        <CardContent className={accountViewMode === "list" ? "p-0" : "p-4"}>
          {accountViewMode === "list" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.merchants.name}</TableHead>
                  <TableHead>{t.settlements.destinationLabel}</TableHead>
                  <TableHead>Beneficiary</TableHead>
                  <TableHead>{locale === "ar" ? "العملة" : "Currency"}</TableHead>
                  <TableHead>{t.operations.status}</TableHead>
                  <TableHead className="text-end">
                    {t.operations.actions}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredAccounts.length ? (
                  filteredAccounts.map((acc) => (
                    <TableRow key={acc.id}>
                      <TableCell className="text-xs font-medium">
                        {acc.merchantName}
                      </TableCell>
                      <TableCell>
                        <p className="text-xs font-medium">{acc.accountLabel}</p>
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {humanizeCode(acc.railCode)}
                          {acc.isDefault ? " · default" : ""}
                        </p>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {acc.beneficiaryName}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {acc.currency}
                      </TableCell>
                      <TableCell
                        className={`text-xs font-medium ${statusTextClass(
                          acc.status === "verified"
                            ? "succeeded"
                            : acc.status === "suspended"
                              ? "failed"
                              : "pending",
                        )}`}
                      >
                        {humanizeCode(acc.status)}
                      </TableCell>
                      <TableCell className="text-end">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setAccountTarget(acc);
                            setAccountNextStatus(
                              acc.status === "verified"
                                ? "suspended"
                                : "verified",
                            );
                            setAccountReason("");
                          }}
                        >
                          <ShieldCheck className="h-3.5 w-3.5" />
                          <span>
                            {acc.status === "verified"
                              ? t.settlements.suspendAction
                              : t.settlements.verifyAction}
                          </span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? t.common.loading : "—"}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filteredAccounts.length ? (
                filteredAccounts.map((acc) => (
                  <div
                    key={acc.id}
                    className="flex flex-col justify-between rounded-[4px] border border-border bg-card p-4 shadow-sm hover:border-primary/50 transition-colors"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold text-foreground">
                            {acc.accountLabel}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {acc.merchantName}
                          </p>
                        </div>
                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] font-semibold capitalize ${statusTextClass(
                            acc.status === "verified"
                              ? "succeeded"
                              : acc.status === "suspended"
                                ? "failed"
                                : "pending",
                          )}`}
                        >
                          {humanizeCode(acc.status)}
                        </span>
                      </div>

                      <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{locale === "ar" ? "القناة" : "Rail"}:</span>
                          <span className="font-mono text-foreground">{humanizeCode(acc.railCode)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Beneficiary:</span>
                          <span className="font-medium text-foreground truncate max-w-[150px]">{acc.beneficiaryName}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{locale === "ar" ? "رقم الحساب" : "Account"}:</span>
                          <span className="font-mono text-foreground">{acc.accountMasked}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{locale === "ar" ? "العملة" : "Currency"}:</span>
                          <span className="font-mono font-medium text-primary">{acc.currency}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-xs">
                      {acc.isDefault ? (
                        <span className="font-mono text-[11px] text-primary font-medium">Default</span>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs gap-1"
                        onClick={() => {
                          setAccountTarget(acc);
                          setAccountNextStatus(
                            acc.status === "verified"
                              ? "suspended"
                              : "verified",
                          );
                          setAccountReason("");
                        }}
                      >
                        <ShieldCheck className="h-3 w-3" />
                        <span>
                          {acc.status === "verified"
                            ? t.settlements.suspendAction
                            : t.settlements.verifyAction}
                        </span>
                      </Button>
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
                  {loading ? t.common.loading : "—"}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(createTarget)}
        onOpenChange={(open) => {
          if (!open) setCreateTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.settlements.generateBatch}</DialogTitle>
            <DialogDescription>
              {createTarget
                ? `${createTarget.merchantName} · ${formatMinorAmount(
                    createTarget.availableMinor,
                    createTarget.currency,
                    locale,
                  )}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateBatch} className="space-y-4">
            {createTarget ? (
              <div className="space-y-1.5">
                <Label htmlFor="stl-acc">
                  {t.settlements.selectAccountLabel}
                </Label>
                <select
                  id="stl-acc"
                  value={selectedPayoutAccountId}
                  onChange={(e) => setSelectedPayoutAccountId(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  {payoutAccounts
                    .filter(
                      (a) =>
                        a.merchantId === createTarget.merchantId &&
                        a.currency === createTarget.currency &&
                        a.status === "verified",
                    )
                    .map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.accountLabel}
                        {acc.isDefault ? " (Default)" : ""}
                      </option>
                    ))}
                  <option value="">{t.settlements.customLabelOption}</option>
                </select>
              </div>
            ) : null}

            {!selectedPayoutAccountId ? (
              <div className="space-y-1.5">
                <Label htmlFor="stl-dest">
                  {t.settlements.destinationLabel}
                </Label>
                <Input
                  id="stl-dest"
                  required
                  minLength={4}
                  maxLength={120}
                  value={destinationLabel}
                  onChange={(e) => setDestinationLabel(e.target.value)}
                  placeholder={t.settlements.destinationPlaceholder}
                />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="stl-notes">{t.settlements.notesLabel}</Label>
              <Textarea
                id="stl-notes"
                maxLength={240}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateTarget(null)}
              >
                {t.merchants.cancel}
              </Button>
              <Button
                type="submit"
                disabled={
                  creating ||
                  (!selectedPayoutAccountId &&
                    destinationLabel.trim().length < 4)
                }
              >
                {t.settlements.createAction}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(accountTarget)}
        onOpenChange={(open) => {
          if (!open) setAccountTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.settlements.reviewAccountTitle}</DialogTitle>
            <DialogDescription>
              {t.settlements.reviewAccountDesc}
            </DialogDescription>
          </DialogHeader>
          {accountTarget ? (
            <form onSubmit={handleUpdateAccountStatus} className="space-y-4">
              <div className="rounded-[4px] border border-border bg-muted/40 p-3 text-xs space-y-1">
                <p className="font-medium">{accountTarget.merchantName}</p>
                <p className="text-muted-foreground">
                  {accountTarget.accountLabel} · {accountTarget.beneficiaryName}
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pa-status">{t.merchants.newStatus}</Label>
                <select
                  id="pa-status"
                  value={accountNextStatus}
                  onChange={(e) =>
                    setAccountNextStatus(
                      e.target.value as "verified" | "suspended",
                    )
                  }
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="verified">{t.settlements.verifyAction}</option>
                  <option value="suspended">
                    {t.settlements.suspendAction}
                  </option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pa-reason">{t.merchants.reasonLabel}</Label>
                <Textarea
                  id="pa-reason"
                  required
                  minLength={8}
                  maxLength={240}
                  value={accountReason}
                  onChange={(e) => setAccountReason(e.target.value)}
                  placeholder={t.merchants.reasonPlaceholder}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setAccountTarget(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={updatingAccount || accountReason.trim().length < 8}
                >
                  {t.merchants.save}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(settleTarget)}
        onOpenChange={(open) => {
          if (!open) setSettleTarget(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.settlements.markSettled}</DialogTitle>
            <DialogDescription>
              {settleTarget
                ? `${settleTarget.id} · ${formatMinorAmount(
                    settleTarget.netAmountMinor,
                    settleTarget.currency,
                    locale,
                  )}`
                : ""}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSettle} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="stl-ref">{t.settlements.refLabel}</Label>
              <Input
                id="stl-ref"
                required
                minLength={4}
                maxLength={80}
                value={settlementRef}
                onChange={(e) => setSettlementRef(e.target.value)}
                placeholder={t.settlements.refPlaceholder}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="stl-settle-notes">
                {t.settlements.notesLabel}
              </Label>
              <Textarea
                id="stl-settle-notes"
                maxLength={240}
                value={settleNotes}
                onChange={(e) => setSettleNotes(e.target.value)}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setSettleTarget(null)}
              >
                {t.merchants.cancel}
              </Button>
              <Button
                type="submit"
                disabled={settling || settlementRef.trim().length < 4}
              >
                {t.settlements.settleAction}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
