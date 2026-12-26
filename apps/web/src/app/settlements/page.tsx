"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Building2,
  Check,
  CreditCard,
  Download,
  ExternalLink,
  Plus,
  RefreshCw,
  Search,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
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

interface BalanceRow {
  merchantId: string;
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

interface SettlementBatchRow {
  id: string;
  merchantId: string;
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
  railCode: string;
  accountLabel: string;
  beneficiaryName: string;
  accountMasked: string;
  currency: string;
  isDefault: number;
  status: string;
  createdAt: string;
}

const BATCH_STATUS_FILTERS = [
  "all",
  "batched",
  "settled",
  "failed",
] as const;

function SettlementsContent() {
  const { merchantId, locale, t } = useApp();
  const searchParams = useSearchParams();

  const [balances, setBalances] = React.useState<BalanceRow[]>([]);
  const [batches, setBatches] = React.useState<SettlementBatchRow[]>([]);
  const [accounts, setAccounts] = React.useState<PayoutAccountRow[]>([]);
  const [loading, setLoading] = React.useState(true);

  const [batchSearch, setBatchSearch] = React.useState("");
  const [batchStatusFilter, setBatchStatusFilter] = React.useState<string>("all");
  const [batchViewMode, setBatchViewMode] = React.useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );

  const [accountSearch, setAccountSearch] = React.useState("");
  const [accountViewMode, setAccountViewMode] = React.useState<ViewMode>("list");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [stlRes, accRes] = await Promise.all([
        fetch(
          `/api/v1/dev/settlements?merchantId=${encodeURIComponent(merchantId)}`,
          { cache: "no-store" },
        ),
        fetch(
          `/api/v1/dev/payout-accounts?merchantId=${encodeURIComponent(merchantId)}`,
          { cache: "no-store" },
        ),
      ]);
      if (stlRes.ok) {
        const data = await stlRes.json();
        setBalances(data.balances ?? []);
        setBatches(data.batches ?? []);
      }
      if (accRes.ok) {
        const accData = await accRes.json();
        setAccounts(accData.accounts ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const statusLabel = (s: string) =>
    t.status[s as keyof typeof t.status] ?? s.replaceAll("_", " ");

  const filteredBatches = React.useMemo(() => {
    let rows = batches;
    if (batchStatusFilter !== "all") {
      rows = rows.filter((b) => b.status === batchStatusFilter);
    }
    return filterItemsByQuery(rows, batchSearch, "all", (b) => [
      b.id,
      b.destinationLabel,
      b.settlementRef,
      b.currency,
      b.status,
    ]);
  }, [batches, batchSearch, batchStatusFilter]);

  const filteredAccounts = React.useMemo(() => {
    return filterItemsByQuery(accounts, accountSearch, "all", (a) => [
      a.accountLabel,
      a.beneficiaryName,
      a.railCode,
      a.accountMasked,
      a.currency,
      a.status,
    ]);
  }, [accounts, accountSearch]);

  const makeDefault = async (accId: string) => {
    const res = await fetch(
      `/api/v1/dev/payout-accounts/${encodeURIComponent(accId)}/default`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantId }),
      },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(data.message ?? "Could not update default account");
      return;
    }
    toast.success(
      locale === "ar"
        ? "تم تحديث حساب التسوية الافتراضي"
        : "Default payout destination updated",
    );
    await load();
  };

  const exportCsv = () => {
    downloadCsv(
      `yemenpay-settlements-${merchantId}.csv`,
      [
        "batch_id",
        "currency",
        "net_amount_minor",
        "gross_amount_minor",
        "refund_amount_minor",
        "status",
        "destination",
        "settlement_ref",
        "created_at",
        "settled_at",
      ],
      filteredBatches.map((b) => [
        b.id,
        b.currency,
        b.netAmountMinor,
        b.grossAmountMinor,
        b.refundAmountMinor,
        b.status,
        b.destinationLabel,
        b.settlementRef ?? "",
        b.createdAt,
        b.settledAt ?? "",
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.settlements.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.settlements.subheading}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/settlements/accounts/new">
            <Button size="sm" className="gap-2">
              <Plus className="h-4 w-4" />
              <span>{t.settlements.addAccount}</span>
            </Button>
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={exportCsv}
            disabled={!filteredBatches.length}
            className="gap-1.5"
          >
            <Download className="h-4 w-4" />
            <span>{t.actions.exportCsv}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
            className="gap-1.5"
          >
            <RefreshCw
              className={loading ? "h-4 w-4 animate-spin" : "h-4 w-4"}
            />
            <span>{t.actions.refresh}</span>
          </Button>
        </div>
      </div>

      {/* Clearing Balance Overview */}
      <div className="space-y-3">
        <h2 className="font-display text-sm font-semibold text-foreground/90">
          {t.settlements.balancesTitle}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {balances.length ? (
            balances.map((bal) => (
              <Card key={bal.currency}>
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center justify-between">
                    <span className="font-mono text-sm">{bal.currency}</span>
                    <span className="text-xs font-normal text-muted-foreground">
                      {bal.succeededPaymentCount}{" "}
                      {locale === "ar" ? "دفعة" : "payments"}
                    </span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.settlements.gross}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMinorAmount(
                        bal.grossSucceededMinor,
                        bal.currency,
                        locale,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.settlements.refunded}
                    </span>
                    <span className="font-mono tabular-nums text-[#c50f1f] dark:text-[#f1707b]">
                      {formatMinorAmount(
                        bal.reservedRefundMinor,
                        bal.currency,
                        locale,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.settlements.disputedHold}
                    </span>
                    <span className="font-mono tabular-nums text-[#c50f1f] dark:text-[#f1707b]">
                      {formatMinorAmount(
                        bal.disputedHoldMinor + bal.chargebackLossMinor,
                        bal.currency,
                        locale,
                      )}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.settlements.settled}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMinorAmount(
                        bal.settledMinor + bal.batchedMinor,
                        bal.currency,
                        locale,
                      )}
                    </span>
                  </div>
                  <div className="border-t border-border pt-2 flex justify-between gap-2 text-sm font-semibold">
                    <span>{t.settlements.available}</span>
                    <span className="font-mono tabular-nums text-primary">
                      {formatMinorAmount(
                        bal.availableMinor,
                        bal.currency,
                        locale,
                      )}
                    </span>
                  </div>
                  {bal.unknownRefundCount > 0 ? (
                    <div className="flex items-start gap-2 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] p-2 text-[11px] text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{t.settlements.holdWarning}</span>
                    </div>
                  ) : null}
                  {bal.openDisputeCount > 0 ? (
                    <div className="flex items-start gap-2 rounded-[4px] border border-[#0f6cbd]/30 bg-[#ebf3fc] p-2 text-[11px] text-[#0f548c] dark:border-[#479ef5]/30 dark:bg-[#0e2a45] dark:text-[#98cbff]">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{t.settlements.disputeWarning}</span>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ))
          ) : (
            <Card className="sm:col-span-2 lg:col-span-3">
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                {loading ? "..." : "—"}
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {/* Payout Batches Section with Search, Filters, and List/Grid */}
      <Card>
        <CardHeader className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <CardTitle>{t.settlements.batchesTitle}</CardTitle>
            <ListGridToggle
              value={batchViewMode}
              onChange={setBatchViewMode}
              listLabel={t.actions.listView}
              gridLabel={t.actions.gridView}
            />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 max-w-md">
              <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                value={batchSearch}
                onChange={(e) => setBatchSearch(e.target.value)}
                placeholder={t.settlements.searchPlaceholder}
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
                    {s === "all" ? t.payments.allStatuses : statusLabel(s)}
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
                  <TableHead>
                    {locale === "ar" ? "الوجهة" : "Destination"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "المبلغ الصافي" : "Net"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "المرجع" : "Reference"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>{locale === "ar" ? "التاريخ" : "Settled"}</TableHead>
                  <TableHead className="text-end">{locale === "ar" ? "إجراء" : "Action"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredBatches.length ? (
                  filteredBatches.map((b) => (
                    <TableRow key={b.id}>
                      <TableCell className="font-mono text-xs font-medium">
                        <Link
                          href={`/settlements/batches/${b.id}`}
                          className="text-primary hover:underline"
                        >
                          {b.id}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                        {b.destinationLabel}
                      </TableCell>
                      <TableCell className="font-mono font-medium tabular-nums">
                        {formatMinorAmount(b.netAmountMinor, b.currency, locale)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {b.settlementRef ?? "—"}
                      </TableCell>
                      <TableCell
                        className={`text-sm font-medium capitalize ${statusTextClass(
                          b.status === "settled" ? "succeeded" : b.status,
                        )}`}
                      >
                        {statusLabel(b.status)}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                        {b.settledAt ? formatDateTime(b.settledAt, locale) : "—"}
                      </TableCell>
                      <TableCell className="text-end">
                        <Link href={`/settlements/batches/${b.id}`}>
                          <Button variant="ghost" size="sm" className="h-7 gap-1 text-xs">
                            <span>{t.actions.viewDetails}</span>
                            <ExternalLink className="h-3 w-3" />
                          </Button>
                        </Link>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : t.settlements.empty}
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
                          <Link
                            href={`/settlements/batches/${b.id}`}
                            className="font-mono text-xs font-semibold text-primary hover:underline"
                          >
                            {b.id}
                          </Link>
                          <p className="mt-0.5 text-xs text-muted-foreground truncate max-w-[180px]">
                            {b.destinationLabel}
                          </p>
                        </div>
                        <span
                          className={`rounded-[3px] border px-2 py-0.5 text-[11px] font-semibold capitalize ${
                            b.status === "settled"
                              ? "border-[#107c41]/30 bg-[#eaf7ee] text-[#107c41] dark:border-[#27ae60]/30 dark:bg-[#123821] dark:text-[#6fcf97]"
                              : "border-[#0f6cbd]/30 bg-[#ebf3fc] text-[#0f6cbd] dark:border-[#479ef5]/30 dark:bg-[#0e2a45] dark:text-[#98cbff]"
                          }`}
                        >
                          {statusLabel(b.status)}
                        </span>
                      </div>

                      <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                        <div className="flex justify-between items-baseline">
                          <span className="text-muted-foreground">{t.settlements.netClearingAmount}:</span>
                          <span className="font-mono text-base font-bold tabular-nums text-foreground">
                            {formatMinorAmount(b.netAmountMinor, b.currency, locale)}
                          </span>
                        </div>
                        <div className="flex justify-between text-muted-foreground">
                          <span>{t.settlements.gross}:</span>
                          <span className="font-mono tabular-nums">
                            {formatMinorAmount(b.grossAmountMinor, b.currency, locale)}
                          </span>
                        </div>
                        {b.refundAmountMinor > 0 ? (
                          <div className="flex justify-between text-[#c50f1f] dark:text-[#f1707b]">
                            <span>{t.settlements.refunded}:</span>
                            <span className="font-mono tabular-nums">
                              -{formatMinorAmount(b.refundAmountMinor, b.currency, locale)}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex justify-between text-muted-foreground">
                          <span>{locale === "ar" ? "المرجع" : "Ref"}:</span>
                          <span className="font-mono">{b.settlementRef ?? "—"}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-[11px] text-muted-foreground">
                      <span className="font-mono">
                        {b.settledAt ? formatDateTime(b.settledAt, locale) : formatDateTime(b.createdAt, locale)}
                      </span>
                      <Link href={`/settlements/batches/${b.id}`}>
                        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-primary gap-1">
                          <span>{t.actions.viewDetails}</span>
                          <ExternalLink className="h-3 w-3" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
                  {loading ? "..." : t.settlements.empty}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Payout Destinations Section with Search, List/Grid, and Link to New */}
      <Card>
        <CardHeader className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>{t.settlements.payoutAccountsTitle}</CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                {locale === "ar"
                  ? "الحسابات المصرفية والمحافظ المعتمدة لتحويل مستحقات المقاصة."
                  : "Verified bank and wallet destinations configured for clearing disbursements."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <ListGridToggle
                value={accountViewMode}
                onChange={setAccountViewMode}
                listLabel={t.actions.listView}
                gridLabel={t.actions.gridView}
              />
              <Link href="/settlements/accounts/new">
                <Button size="sm" variant="outline" className="gap-1.5">
                  <Plus className="h-4 w-4" />
                  <span>{t.settlements.addAccount}</span>
                </Button>
              </Link>
            </div>
          </div>

          <div className="relative max-w-md">
            <Search className="absolute start-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              value={accountSearch}
              onChange={(e) => setAccountSearch(e.target.value)}
              placeholder={locale === "ar" ? "ابحث عن تسمية الحساب، المستفيد، أو القناة..." : "Search account label, beneficiary, or rail..."}
              className="ps-9"
            />
          </div>
        </CardHeader>

        <CardContent className={accountViewMode === "list" ? "p-0" : "p-4"}>
          {accountViewMode === "list" ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.settlements.accountLabelField}</TableHead>
                  <TableHead>{t.settlements.beneficiaryLabel}</TableHead>
                  <TableHead>{t.payments.currencyLabel}</TableHead>
                  <TableHead>{locale === "ar" ? "رقم الحساب" : "Account"}</TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredAccounts.length ? (
                  filteredAccounts.map((acc) => (
                    <TableRow key={acc.id}>
                      <TableCell>
                        <p className="text-xs font-semibold">{acc.accountLabel}</p>
                        <p className="font-mono text-[11px] text-muted-foreground uppercase">
                          {acc.railCode}
                        </p>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {acc.beneficiaryName}
                      </TableCell>
                      <TableCell className="font-mono text-xs">
                        {acc.currency}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {acc.accountMasked}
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
                        {statusLabel(acc.status)}
                      </TableCell>
                      <TableCell className="text-end">
                        {acc.isDefault ? (
                          <span className="inline-flex items-center gap-1 text-xs font-medium text-primary">
                            <Check className="h-3.5 w-3.5" />
                            <span>{t.settlements.defaultLabel}</span>
                          </span>
                        ) : acc.status === "verified" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void makeDefault(acc.id)}
                            className="h-7 text-xs"
                          >
                            {t.settlements.setDefault}
                          </Button>
                        ) : (
                          <span className="text-xs text-muted-foreground">—</span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : t.settlements.noAccounts}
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
                        <div className="flex items-center gap-2">
                          <div className="rounded-[4px] border border-border bg-background p-1.5 text-primary">
                            {acc.railCode.includes("wallet") ? (
                              <Wallet className="h-4 w-4" />
                            ) : (
                              <Building2 className="h-4 w-4" />
                            )}
                          </div>
                          <div>
                            <p className="text-xs font-semibold text-foreground">
                              {acc.accountLabel}
                            </p>
                            <p className="text-[10px] font-mono text-muted-foreground uppercase">
                              {acc.railCode}
                            </p>
                          </div>
                        </div>

                        <span
                          className={`rounded-[3px] border px-1.5 py-0.5 text-[10px] font-semibold capitalize ${
                            acc.status === "verified"
                              ? "border-[#107c41]/30 bg-[#eaf7ee] text-[#107c41] dark:border-[#27ae60]/30 dark:bg-[#123821] dark:text-[#6fcf97]"
                              : "border-[#f7b955]/40 bg-[#fff8eb] text-[#8a5d00] dark:border-[#f7b955]/20 dark:bg-[#3a2a12] dark:text-[#f7d288]"
                          }`}
                        >
                          {statusLabel(acc.status)}
                        </span>
                      </div>

                      <div className="space-y-1.5 border-t border-border pt-2 text-xs">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{t.settlements.beneficiaryLabel}:</span>
                          <span className="font-medium text-foreground truncate max-w-[150px]">
                            {acc.beneficiaryName}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{locale === "ar" ? "رقم الحساب" : "Account"}:</span>
                          <span className="font-mono text-foreground">{acc.accountMasked}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{t.payments.currencyLabel}:</span>
                          <span className="font-mono font-medium text-primary">{acc.currency}</span>
                        </div>
                      </div>
                    </div>

                    <div className="mt-3 flex items-center justify-between border-t border-border pt-2 text-xs">
                      {acc.isDefault ? (
                        <span className="inline-flex items-center gap-1 font-medium text-primary">
                          <Check className="h-3.5 w-3.5" />
                          <span>{t.settlements.defaultLabel}</span>
                        </span>
                      ) : acc.status === "verified" ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void makeDefault(acc.id)}
                          className="h-7 px-2 text-xs"
                        >
                          {t.settlements.setDefault}
                        </Button>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">
                          {locale === "ar" ? "بانتظار توثيق الإدارة" : "Pending verification"}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              ) : (
                <div className="col-span-full py-8 text-center text-sm text-muted-foreground">
                  {loading ? "..." : t.settlements.noAccounts}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export default function SettlementsPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex h-64 items-center justify-center">
          <RefreshCw className="h-6 w-6 animate-spin text-muted-foreground" />
        </div>
      }
    >
      <SettlementsContent />
    </React.Suspense>
  );
}
