"use client";

import * as React from "react";
import { Download, RefreshCw } from "lucide-react";
import { useApp } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { downloadCsv, formatDateTime, formatMinorAmount } from "@/lib/utils";

interface LedgerResponse {
  balanceByCurrency: Record<
    string,
    { debitMinor: number; creditMinor: number; balanced: boolean }
  >;
  entries: Array<{
    id: string;
    paymentIntentId: string | null;
    currency: string;
    memo: string;
    createdAt: string;
    lines: Array<{
      id: string;
      accountCode: string;
      accountLabel: string;
      direction: string;
      amountMinor: number;
      currency: string;
    }>;
  }>;
}

export default function LedgerPage() {
  const { merchantId, locale, t } = useApp();
  const [data, setData] = React.useState<LedgerResponse | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/ledger?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        setData((await res.json()) as LedgerResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.ledger.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.ledger.subheading}
          </p>
        </div>
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Button
            variant="outline"
            size="sm"
            disabled={!data?.entries?.length}
            onClick={() =>
              downloadCsv(
                `yemenpay-ledger-${merchantId}.csv`,
                [
                  "entryId",
                  "paymentIntentId",
                  "accountCode",
                  "accountLabel",
                  "direction",
                  "amountMinor",
                  "currency",
                  "createdAt",
                ],
                (data?.entries ?? []).flatMap((entry) =>
                  entry.lines.map((line) => [
                    entry.id,
                    entry.paymentIntentId ?? "",
                    line.accountCode,
                    line.accountLabel,
                    line.direction,
                    line.amountMinor,
                    line.currency,
                    entry.createdAt,
                  ]),
                ),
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
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {data && Object.entries(data.balanceByCurrency).length > 0 ? (
          Object.entries(data.balanceByCurrency).map(([currency, bal]) => (
            <Card key={currency}>
              <CardHeader className="pb-2 flex flex-row items-center justify-between space-y-0">
                <CardTitle className="font-mono text-sm">{currency}</CardTitle>
                <span
                  className={
                    bal.balanced
                      ? "text-xs font-medium text-[#107c10] dark:text-[#54b054]"
                      : "text-xs font-medium text-[#c50f1f] dark:text-[#f1707b]"
                  }
                >
                  {bal.balanced ? t.ledger.balanced : t.ledger.imbalanced}
                </span>
              </CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    {t.ledger.debits}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatMinorAmount(bal.debitMinor, currency, locale)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">
                    {t.ledger.credits}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatMinorAmount(bal.creditMinor, currency, locale)}
                  </span>
                </div>
              </CardContent>
            </Card>
          ))
        ) : (
          <Card>
            <CardContent className="py-6 text-sm text-muted-foreground">
              {loading ? "..." : "—"}
            </CardContent>
          </Card>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.ledger.entriesTitle}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{locale === "ar" ? "القيد" : "Entry"}</TableHead>
                <TableHead>{locale === "ar" ? "الحساب" : "Account"}</TableHead>
                <TableHead>{locale === "ar" ? "الاتجاه" : "Side"}</TableHead>
                <TableHead className="text-end">
                  {locale === "ar" ? "المبلغ" : "Amount"}
                </TableHead>
                <TableHead>{locale === "ar" ? "الوقت" : "Time"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.entries.flatMap((entry) =>
                entry.lines.map((line) => (
                  <TableRow key={line.id}>
                    <TableCell>
                      <p className="font-mono text-xs font-medium">
                        {entry.id}
                      </p>
                      <p className="font-mono text-xs text-muted-foreground">
                        {entry.paymentIntentId ?? "—"}
                      </p>
                    </TableCell>
                    <TableCell className="text-xs">
                      <span className="font-mono">{line.accountCode}</span> ·{" "}
                      {line.accountLabel}
                    </TableCell>
                    <TableCell className="font-mono text-xs uppercase">
                      {line.direction}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {formatMinorAmount(
                        line.amountMinor,
                        line.currency,
                        locale,
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(entry.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                )),
              )}
              {!data?.entries.length ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {loading ? "..." : "—"}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
