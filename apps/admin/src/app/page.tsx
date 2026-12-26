"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { toast } from "sonner";
import { ArrowRight, RefreshCw } from "lucide-react";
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
import { formatDateTime, formatMinorAmount, humanizeCode } from "@/lib/utils";

interface OverviewResponse {
  environment: string;
  sqliteFile: string;
  metrics: {
    totalMerchants: number;
    activeMerchants: number;
    activeProviders: number;
    unresolvedAttempts: number;
    unknownAttempts: number;
    unknownRefunds?: number;
    pendingSettlements?: number;
    openDisputes?: number;
    deadLetterEvents: number;
    batchesNeedingReview: number;
    volumeByCurrency: Record<string, number>;
  };
  providerStats: Array<{
    code: string;
    displayName: string;
    total: number;
    succeeded: number;
    unknown: number;
    failed: number;
  }>;
  recentAudit: Array<{
    id: string;
    actor: string;
    action: string;
    entityType: string;
    entityId: string;
    reason: string;
    createdAt: string;
  }>;
}

export default function AdminOverviewPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<OverviewResponse>(
        "/api/v1/dev/admin/overview",
      );
      setData(res);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void load();
  }, [load]);

  const metrics = data?.metrics;
  const volumeEntries = Object.entries(metrics?.volumeByCurrency ?? {});

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.overview.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.overview.subtitle}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>{t.overview.refresh}</span>
        </Button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t.overview.activeMerchants}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {metrics?.activeMerchants ?? "—"}
              <span className="ms-1.5 text-sm font-normal text-muted-foreground">
                / {metrics?.totalMerchants ?? "—"}
              </span>
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t.overview.activeProviders}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {metrics?.activeProviders ?? "—"}
            </CardTitle>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t.overview.unresolvedQueue}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums text-[#986f0b] dark:text-[#f7b955]">
              {metrics?.unresolvedAttempts ?? "—"}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {t.overview.unknownHeld}:{" "}
              <span className="font-mono tabular-nums">
                {metrics?.unknownAttempts ?? 0}
              </span>
            </p>
          </CardHeader>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>{t.overview.batchesReview}</CardDescription>
            <CardTitle className="font-mono text-2xl tabular-nums">
              {metrics?.batchesNeedingReview ?? "—"}
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              {t.overview.deadLetter}:{" "}
              <span className="font-mono tabular-nums">
                {metrics?.deadLetterEvents ?? 0}
              </span>
            </p>
          </CardHeader>
        </Card>
      </div>

      {/* Settled Volume by Currency */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle>{t.overview.settledVolume}</CardTitle>
        </CardHeader>
        <CardContent>
          {volumeEntries.length === 0 ? (
            <p className="text-sm text-muted-foreground">—</p>
          ) : (
            <div className="flex flex-wrap gap-6">
              {volumeEntries.map(([currency, minor]) => (
                <div key={currency}>
                  <p className="text-xs text-muted-foreground">{currency}</p>
                  <p className="font-mono text-xl font-semibold tabular-nums">
                    {formatMinorAmount(minor, currency, locale)}
                  </p>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Chart + Queues */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t.overview.providerOutcomes}</CardTitle>
            <CardDescription>{t.overview.providerOutcomesDesc}</CardDescription>
          </CardHeader>
          <CardContent className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={data?.providerStats ?? []}
                margin={{ top: 8, right: 12, left: 0, bottom: 4 }}
              >
                <CartesianGrid
                  strokeDasharray="0"
                  stroke="var(--border)"
                  vertical={false}
                />
                <XAxis
                  dataKey="displayName"
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  axisLine={{ stroke: "var(--border)" }}
                  tickLine={false}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--card)",
                    borderColor: "var(--border)",
                    borderRadius: "4px",
                    boxShadow: "var(--fluent-shadow-4)",
                    color: "var(--foreground)",
                    fontSize: "12px",
                  }}
                />
                <Bar
                  dataKey="succeeded"
                  name="Succeeded"
                  fill="#107c10"
                  radius={[2, 2, 0, 0]}
                />
                <Bar
                  dataKey="unknown"
                  name="Unknown"
                  fill="#ca5010"
                  radius={[2, 2, 0, 0]}
                />
                <Bar
                  dataKey="failed"
                  name="Failed"
                  fill="#c50f1f"
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t.overview.queuesTitle}</CardTitle>
            <CardDescription>{t.overview.queuesDesc}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Link
              href="/operations"
              className="flex min-h-[44px] items-center justify-between rounded-[4px] border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-border-strong hover:bg-secondary"
            >
              <span>{t.overview.openOperations}</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </Link>
            <Link
              href="/refunds"
              className="flex min-h-[44px] items-center justify-between rounded-[4px] border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-border-strong hover:bg-secondary"
            >
              <span>
                {t.nav.refunds}
                {metrics?.unknownRefunds
                  ? ` (${metrics.unknownRefunds} unknown)`
                  : ""}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </Link>
            <Link
              href="/disputes"
              className="flex min-h-[44px] items-center justify-between rounded-[4px] border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-border-strong hover:bg-secondary"
            >
              <span>
                {t.nav.disputes}
                {metrics?.openDisputes ? ` (${metrics.openDisputes} open)` : ""}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </Link>
            <Link
              href="/settlements"
              className="flex min-h-[44px] items-center justify-between rounded-[4px] border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-border-strong hover:bg-secondary"
            >
              <span>
                {t.nav.settlements}
                {metrics?.pendingSettlements
                  ? ` (${metrics.pendingSettlements} pending)`
                  : ""}
              </span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </Link>
            <Link
              href="/reconciliation"
              className="flex min-h-[44px] items-center justify-between rounded-[4px] border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-border-strong hover:bg-secondary"
            >
              <span>{t.overview.openReconciliation}</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </Link>
            <Link
              href="/outbox"
              className="flex min-h-[44px] items-center justify-between rounded-[4px] border border-border px-3 py-2 text-sm font-medium transition-colors hover:border-border-strong hover:bg-secondary"
            >
              <span>{t.overview.openOutbox}</span>
              <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground rtl:rotate-180" />
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Recent Audit */}
      <Card>
        <CardHeader>
          <CardTitle>{t.overview.recentAudit}</CardTitle>
          <CardDescription>{t.overview.recentAuditDesc}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {!data?.recentAudit?.length ? (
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
                {data.recentAudit.map((row) => (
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
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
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
