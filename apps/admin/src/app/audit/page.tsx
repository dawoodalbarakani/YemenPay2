"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { CheckCircle2, Download, RefreshCw, XCircle } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  humanizeCode,
} from "@/lib/utils";

interface LedgerResponse {
  balanceByCurrency: Record<
    string,
    { debitMinor: number; creditMinor: number; balanced: boolean }
  >;
}

interface AuditLog {
  id: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string;
  reason: string;
  createdAt: string;
}

export default function AuditPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [ledger, setLedger] = useState<LedgerResponse | null>(null);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ledgerRes, auditRes] = await Promise.all([
        apiFetch<LedgerResponse>("/api/v1/dev/admin/ledger"),
        apiFetch<{ logs: AuditLog[] }>("/api/v1/dev/admin/audit"),
      ]);
      setLedger(ledgerRes);
      setLogs(auditRes.logs);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void load();
  }, [load]);

  const currencies = Object.entries(ledger?.balanceByCurrency ?? {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.audit.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.audit.subtitle}
          </p>
        </div>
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

      <p className="rounded-xl border border-border bg-secondary/40 p-4 text-xs text-muted-foreground">
        {t.audit.memoDisclaimer}
      </p>

      {/* Per-currency double-entry balance cards */}
      {currencies.length === 0 ? (
        <Card>
          <CardHeader>
            <CardDescription>{t.audit.noEntries}</CardDescription>
          </CardHeader>
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {currencies.map(([currency, bal]) => {
            const variance = bal.debitMinor - bal.creditMinor;
            return (
              <Card key={currency}>
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <CardTitle className="font-mono text-base">
                      {currency}
                    </CardTitle>
                    <span
                      className={`inline-flex items-center gap-1 text-xs font-medium ${
                        bal.balanced
                          ? "text-[#107c10] dark:text-[#54b054]"
                          : "text-[#c50f1f] dark:text-[#f1707b]"
                      }`}
                    >
                      {bal.balanced ? (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      ) : (
                        <XCircle className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {bal.balanced ? t.audit.balanced : t.audit.imbalanced}
                      </span>
                    </span>
                  </div>
                </CardHeader>
                <CardContent className="space-y-2 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.audit.debits}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMinorAmount(bal.debitMinor, currency, locale)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.audit.credits}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMinorAmount(bal.creditMinor, currency, locale)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 border-t border-border pt-2">
                    <span className="text-muted-foreground">
                      {t.audit.difference}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatMinorAmount(variance, currency, locale)}
                    </span>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* Audit Log */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0">
          <CardTitle>{t.audit.auditTitle}</CardTitle>
          <Button
            variant="outline"
            size="sm"
            disabled={logs.length === 0}
            onClick={() =>
              downloadCsv(
                "yemenpay-audit-logs.csv",
                [
                  "id",
                  "createdAt",
                  "actor",
                  "action",
                  "entityType",
                  "entityId",
                  "reason",
                ],
                logs.map((row) => [
                  row.id,
                  row.createdAt,
                  row.actor,
                  row.action,
                  row.entityType,
                  row.entityId,
                  row.reason,
                ]),
              )
            }
          >
            <Download className="h-4 w-4" />
            <span>{locale === "ar" ? "تصدير CSV" : "Export CSV"}</span>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          {logs.length === 0 ? (
            <p className="p-5 pt-0 text-sm text-muted-foreground">
              {t.overview.noAudit}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.audit.time}</TableHead>
                  <TableHead>{t.audit.actor}</TableHead>
                  <TableHead>{t.audit.action}</TableHead>
                  <TableHead>{t.audit.entity}</TableHead>
                  <TableHead>{t.audit.reason}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(row.createdAt, locale)}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {row.actor}
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      {humanizeCode(row.action)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {row.entityType} · {row.entityId}
                    </TableCell>
                    <TableCell className="max-w-sm whitespace-normal text-xs text-muted-foreground">
                      {row.reason}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
