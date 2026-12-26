"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Save } from "lucide-react";
import { toast } from "sonner";
import { useAdmin } from "@/components/admin-providers";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";

interface MerchantDetailPayload {
  merchant: {
    id: string;
    name: string;
    businessType: string;
    city: string;
    status: string;
    paymentCount: number;
    succeededYerMinor: number;
    kycTier: string;
    dailyLimitMinor: number;
    supportEmail?: string | null;
    createdAt: string;
    updatedAt: string;
  };
  profile: {
    defaultCurrency: string;
    supportEmail: string;
    supportPhone: string;
    websiteUrl: string | null;
    kycTier: string;
    dailyLimitMinor: number;
  };
  utilization: {
    todayVolumeMinor: number;
    dailyLimitMinor: number;
    remainingMinor: number;
    percentUsed: number;
    exceeded: boolean;
  };
  paymentLinks: Array<{
    id: string;
    code: string;
    title: string;
    amountMinor: number;
    currency: string;
    providerDisplayName: string;
    usedCount: number;
    maxUses: number | null;
    collectedMinor: number;
    status: string;
  }>;
  recentPayments: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    providerCode: string | null;
    customerRef: string | null;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    actor: string;
    action: string;
    reason: string;
    createdAt: string;
  }>;
}

export default function AdminMerchantDetailPage() {
  const params = useParams<{ id: string }>();
  const { t, locale, apiFetch } = useAdmin();
  const [data, setData] = useState<MerchantDetailPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState("");
  const [city, setCity] = useState("");
  const [businessType, setBusinessType] = useState("retail");
  const [status, setStatus] = useState("active");
  const [kycTier, setKycTier] = useState("sandbox_tier_1");
  const [dailyLimitMinor, setDailyLimitMinor] = useState("10000000");
  const [reason, setReason] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await apiFetch<MerchantDetailPayload>(
        `/api/v1/dev/admin/merchants/${params.id}`,
      );
      setData(payload);
      setName(payload.merchant.name);
      setCity(payload.merchant.city);
      setBusinessType(payload.merchant.businessType);
      setStatus(payload.merchant.status);
      setKycTier(payload.merchant.kycTier);
      setDailyLimitMinor(String(payload.merchant.dailyLimitMinor));
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!data) return;
    setSaving(true);
    try {
      const parsedLimit = Number.parseInt(dailyLimitMinor, 10);
      await apiFetch(`/api/v1/dev/admin/merchants/${data.merchant.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          city,
          businessType,
          status,
          kycTier,
          dailyLimitMinor: parsedLimit,
          reason,
        }),
      });
      toast.success(
        locale === "ar"
          ? `تم حفظ تعديلات التاجر ${name}`
          : `Saved governance changes for ${name}`,
      );
      setReason("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="h-48 animate-pulse rounded-[8px] border border-border bg-card" />
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <Button variant="outline" size="sm" asChild>
          <Link href="/merchants">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.merchants.back}</span>
          </Link>
        </Button>
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t.merchants.notFound}
          </CardContent>
        </Card>
      </div>
    );
  }

  const {
    merchant,
    profile,
    utilization,
    paymentLinks,
    recentPayments,
    auditLogs,
  } = data;
  const clampedPercent = Math.max(0, Math.min(100, utilization.percentUsed));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/merchants" className="hover:text-foreground">
              {t.merchants.title}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-mono text-foreground">{merchant.id}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {merchant.name}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>{merchant.city}</span>
            <span aria-hidden="true">·</span>
            <span>{merchant.businessType}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold capitalize ${statusTextClass(merchant.status)}`}
            >
              {merchant.status}
            </span>
          </div>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/merchants">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.merchants.back}</span>
          </Link>
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">
            {t.merchants.yerVolume}
          </p>
          <p className="mt-1 font-display font-mono text-xl font-semibold tabular-nums">
            {formatMinorAmount(merchant.succeededYerMinor, "YER", locale)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">
            {t.merchants.payments}
          </p>
          <p className="mt-1 font-display font-mono text-xl font-semibold tabular-nums">
            {merchant.paymentCount}
          </p>
        </Card>
        <Card className="p-4 space-y-2">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span>{t.merchants.dailyUsed}</span>
            <span className="font-mono font-medium text-foreground tabular-nums">
              {clampedPercent}%
            </span>
          </div>
          <p className="font-mono text-sm font-semibold tabular-nums">
            {formatMinorAmount(
              utilization.todayVolumeMinor,
              profile.defaultCurrency,
              locale,
            )}{" "}
            /{" "}
            {formatMinorAmount(
              utilization.dailyLimitMinor,
              profile.defaultCurrency,
              locale,
            )}
          </p>
          <svg
            viewBox="0 0 100 6"
            className="h-2 w-full overflow-hidden rounded-[2px] bg-secondary"
            aria-label={`${clampedPercent}% daily quota used`}
          >
            <rect
              x="0"
              y="0"
              width={clampedPercent}
              height="6"
              fill={utilization.exceeded ? "#c50f1f" : "#0f6cbd"}
            />
          </svg>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.merchants.editTitle}</CardTitle>
          <CardDescription>{t.merchants.editDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="detail-mrc-name">{t.merchants.name}</Label>
                <Input
                  id="detail-mrc-name"
                  required
                  minLength={3}
                  maxLength={100}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="detail-mrc-city">{t.merchants.city}</Label>
                <Input
                  id="detail-mrc-city"
                  required
                  minLength={2}
                  maxLength={60}
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="detail-mrc-type">
                  {t.merchants.businessType}
                </Label>
                <select
                  id="detail-mrc-type"
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="retail">retail</option>
                  <option value="healthcare">healthcare</option>
                  <option value="education">education</option>
                  <option value="ecommerce">ecommerce</option>
                  <option value="telecom">telecom</option>
                  <option value="hospitality">hospitality</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="detail-mrc-status">{t.merchants.status}</Label>
                <select
                  id="detail-mrc-status"
                  value={status}
                  onChange={(e) => setStatus(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="active">{t.merchants.active}</option>
                  <option value="pending">{t.merchants.pending}</option>
                  <option value="suspended">{t.merchants.suspended}</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="detail-mrc-tier">{t.merchants.kycTier}</Label>
                <select
                  id="detail-mrc-tier"
                  value={kycTier}
                  onChange={(e) => setKycTier(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="sandbox_tier_1">{t.merchants.tier1}</option>
                  <option value="sandbox_tier_2">{t.merchants.tier2}</option>
                  <option value="sandbox_enterprise">
                    {t.merchants.tierEnterprise}
                  </option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="detail-mrc-limit">
                  {t.merchants.dailyLimitMinorLabel}
                </Label>
                <Input
                  id="detail-mrc-limit"
                  type="number"
                  required
                  min={100000}
                  max={500000000000}
                  step={1000}
                  value={dailyLimitMinor}
                  onChange={(e) => setDailyLimitMinor(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="detail-mrc-reason">
                {t.merchants.reasonLabel}
              </Label>
              <Textarea
                id="detail-mrc-reason"
                required
                minLength={8}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t.merchants.reasonPlaceholder}
              />
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={
                  saving || name.trim().length < 3 || reason.trim().length < 8
                }
              >
                <Save className="h-4 w-4" />
                <span>{t.merchants.saveAll}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.merchants.merchantLinks}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.merchants.linkTitleCol}</TableHead>
                <TableHead>{t.operations.provider}</TableHead>
                <TableHead className="text-end">
                  {t.operations.amount}
                </TableHead>
                <TableHead className="text-end">
                  {t.merchants.linkUsesCol}
                </TableHead>
                <TableHead className="text-end">
                  {t.merchants.linkCollectedCol}
                </TableHead>
                <TableHead>{t.merchants.status}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paymentLinks.map((l) => (
                <TableRow key={l.id}>
                  <TableCell>
                    <p className="font-medium text-sm">{l.title}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      {l.code}
                    </p>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {l.providerDisplayName}
                  </TableCell>
                  <TableCell className="text-end font-mono tabular-nums">
                    {formatMinorAmount(l.amountMinor, l.currency, locale)}
                  </TableCell>
                  <TableCell className="text-end font-mono text-xs tabular-nums">
                    {l.maxUses === null
                      ? `${l.usedCount} / ∞`
                      : `${l.usedCount} / ${l.maxUses}`}
                  </TableCell>
                  <TableCell className="text-end font-mono tabular-nums">
                    {formatMinorAmount(l.collectedMinor, l.currency, locale)}
                  </TableCell>
                  <TableCell
                    className={`text-xs font-medium capitalize ${statusTextClass(l.status)}`}
                  >
                    {l.status}
                  </TableCell>
                </TableRow>
              ))}
              {!paymentLinks.length ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {t.merchants.linkEmpty}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{t.merchants.recentPayments}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.operations.attempt}</TableHead>
                  <TableHead>{t.operations.amount}</TableHead>
                  <TableHead>{t.operations.status}</TableHead>
                  <TableHead>{t.operations.updated}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recentPayments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell className="font-mono text-xs">{p.id}</TableCell>
                    <TableCell className="font-mono tabular-nums">
                      {formatMinorAmount(p.amountMinor, p.currency, locale)}
                    </TableCell>
                    <TableCell
                      className={`text-xs font-medium ${statusTextClass(p.status)}`}
                    >
                      {p.status}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(p.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
                {!recentPayments.length ? (
                  <TableRow>
                    <TableCell
                      colSpan={4}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      —
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t.merchants.merchantAudit}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.audit.action}</TableHead>
                  <TableHead>{t.audit.reason}</TableHead>
                  <TableHead>{t.audit.time}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditLogs.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-mono text-xs">
                      {a.action}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {a.reason}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(a.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
                {!auditLogs.length ? (
                  <TableRow>
                    <TableCell
                      colSpan={3}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {t.overview.noAudit}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
