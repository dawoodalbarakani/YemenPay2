"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Plus, RefreshCw } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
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
import {
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";

interface OverviewResponse {
  merchant: { id: string; name: string; status: string } | null;
  metrics: {
    totalIntents: number;
    succeededCount: number;
    unresolvedCount: number;
    failedCount: number;
    volumeByCurrency: Record<string, number>;
  };
  volumeSeries: Array<{ day: string; succeededMinor: number; count: number }>;
  recentPayments: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    description: string | null;
    providerCode: string | null;
    providerReference: string | null;
    createdAt: string;
  }>;
}

export default function OverviewPage() {
  const { merchantId, locale, t } = useApp();
  const [data, setData] = React.useState<OverviewResponse | null>(null);
  const [loading, setLoading] = React.useState(true);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/overview?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        setData((await res.json()) as OverviewResponse);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const statusLabel = (status: string) =>
    t.status[status as keyof typeof t.status] ?? status;

  const chartData = React.useMemo(
    () =>
      (data?.volumeSeries ?? []).map((item) => ({
        day: item.day,
        volumeMajor: Math.round(item.succeededMinor / 100),
      })),
    [data],
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.overview.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.overview.subheading}
          </p>
        </div>
        <div className="flex items-center gap-2">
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
          <Button asChild size="sm">
            <Link href="/payments?new=1">
              <Plus className="h-4 w-4" />
              <span>{t.actions.newPayment}</span>
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.overview.totalPayments}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums">
              {data ? data.metrics.totalIntents : "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.overview.succeeded}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#107c10] dark:text-[#54b054]">
              {data ? data.metrics.succeededCount : "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.overview.unresolved}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#986f0b] dark:text-[#f7b955]">
              {data ? data.metrics.unresolvedCount : "—"}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {t.overview.failed}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-2xl font-semibold tabular-nums text-[#c50f1f] dark:text-[#f1707b]">
              {data ? data.metrics.failedCount : "—"}
            </p>
          </CardContent>
        </Card>
      </div>

      {data && Object.keys(data.metrics.volumeByCurrency).length > 0 ? (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {locale === "ar"
                ? "إجمالي المدفوعات الناجحة حسب العملة"
                : "Succeeded volume by currency"}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-x-8 gap-y-2">
            {Object.entries(data.metrics.volumeByCurrency).map(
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

      <Card>
        <CardHeader>
          <CardTitle>{t.overview.volumeChart}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
              >
                <CartesianGrid
                  strokeDasharray="0"
                  stroke="var(--border)"
                  vertical={false}
                />
                <XAxis
                  dataKey="day"
                  tick={{ fill: "var(--muted-foreground)", fontSize: 12 }}
                  axisLine={{ stroke: "var(--border)" }}
                  tickLine={false}
                />
                <YAxis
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
                  dataKey="volumeMajor"
                  name="YER"
                  fill="var(--primary)"
                  radius={[2, 2, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-row items-center justify-between space-y-0">
          <CardTitle>{t.overview.recentPayments}</CardTitle>
          <Link
            href="/payments"
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <span>{t.overview.viewAll}</span>
            <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{locale === "ar" ? "الطلب" : "Intent"}</TableHead>
                <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                <TableHead>{locale === "ar" ? "المزود" : "Provider"}</TableHead>
                <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
                <TableHead className="text-end" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data?.recentPayments.length ? (
                data.recentPayments.map((pi) => (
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
                    <TableCell
                      className={`text-sm font-medium ${statusTextClass(pi.status)}`}
                    >
                      {statusLabel(pi.status)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(pi.createdAt, locale)}
                    </TableCell>
                    <TableCell className="text-end">
                      <Link
                        href={`/payments/${pi.id}`}
                        className="text-xs font-medium text-primary hover:underline"
                      >
                        {t.actions.viewDetails}
                      </Link>
                    </TableCell>
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {loading ? "..." : t.overview.empty}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
