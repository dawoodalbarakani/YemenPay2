"use client";

import { Suspense, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { Gauge, Link2, Plus, RefreshCw, Search, Settings2 } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { ListGridToggle } from "@/components/view-toggle";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { formatMinorAmount, statusTextClass } from "@/lib/utils";
import {
  filterItemsByQuery,
  normalizeViewMode,
  type ViewMode,
} from "@/lib/view-mode";

interface MerchantRow {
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
}

interface AdminPaymentLinkRow {
  id: string;
  merchantId: string;
  merchantName: string;
  code: string;
  title: string;
  amountMinor: number;
  currency: string;
  providerDisplayName: string;
  maxUses: number | null;
  usedCount: number;
  collectedMinor: number;
  status: string;
}

const MERCHANT_STATUS_FILTERS = [
  "all",
  "active",
  "pending",
  "suspended",
] as const;

function MerchantsContent() {
  const { t, locale, apiFetch } = useAdmin();
  const searchParams = useSearchParams();
  const [merchants, setMerchants] = useState<MerchantRow[]>([]);
  const [paymentLinks, setPaymentLinks] = useState<AdminPaymentLinkRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );
  const [selected, setSelected] = useState<MerchantRow | null>(null);
  const [nextStatus, setNextStatus] = useState("active");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const filteredMerchants = useMemo(() => {
    const byStatus =
      statusFilter === "all"
        ? merchants
        : merchants.filter((m) => m.status === statusFilter);
    return filterItemsByQuery(byStatus, search, (m) => [
      m.name,
      m.id,
      m.city,
      m.businessType,
      m.kycTier,
    ]);
  }, [merchants, search, statusFilter]);

  const [linkTarget, setLinkTarget] = useState<AdminPaymentLinkRow | null>(
    null,
  );
  const [linkNextStatus, setLinkNextStatus] = useState<"active" | "suspended">(
    "suspended",
  );
  const [linkReason, setLinkReason] = useState("");
  const [linkSaving, setLinkSaving] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newBusinessType, setNewBusinessType] = useState("retail");
  const [newCity, setNewCity] = useState("Sanaa");
  const [newStatus, setNewStatus] = useState<"pending" | "active">("active");
  const [creating, setCreating] = useState(false);

  const [limitTarget, setLimitTarget] = useState<MerchantRow | null>(null);
  const [limitKycTier, setLimitKycTier] = useState("sandbox_tier_1");
  const [limitMinorInput, setLimitMinorInput] = useState("10000000");
  const [limitReason, setLimitReason] = useState("");
  const [limitSaving, setLimitSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [mrcRes, linkRes] = await Promise.all([
        apiFetch<{ merchants: MerchantRow[] }>("/api/v1/dev/admin/merchants"),
        apiFetch<{ links: AdminPaymentLinkRow[] }>(
          "/api/v1/dev/admin/payment-links",
        ),
      ]);
      setMerchants(mrcRes.merchants);
      setPaymentLinks(linkRes.links);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void load();
  }, [load]);

  function openDialog(merchant: MerchantRow) {
    setSelected(merchant);
    setNextStatus(merchant.status === "active" ? "suspended" : "active");
    setReason("");
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!selected) return;
    setSaving(true);
    try {
      await apiFetch(`/api/v1/dev/admin/merchants/${selected.id}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus, reason }),
      });
      toast.success(`${selected.name} → ${nextStatus}`);
      setSelected(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setSaving(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await apiFetch<{ merchant: MerchantRow }>(
        "/api/v1/dev/admin/merchants",
        {
          method: "POST",
          body: JSON.stringify({
            name: newName,
            businessType: newBusinessType,
            city: newCity,
            status: newStatus,
          }),
        },
      );
      toast.success(
        locale === "ar"
          ? `تم إضافة التاجر ${res.merchant.name}`
          : `Onboarded ${res.merchant.name}`,
      );
      setCreateOpen(false);
      setNewName("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setCreating(false);
    }
  }

  function openLinkDialog(link: AdminPaymentLinkRow) {
    setLinkTarget(link);
    setLinkNextStatus(link.status === "suspended" ? "active" : "suspended");
    setLinkReason("");
  }

  async function handleSaveLinkStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!linkTarget) return;
    setLinkSaving(true);
    try {
      await apiFetch(
        `/api/v1/dev/admin/payment-links/${linkTarget.id}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: linkNextStatus, reason: linkReason }),
        },
      );
      toast.success(`${linkTarget.code} → ${linkNextStatus}`);
      setLinkTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLinkSaving(false);
    }
  }

  function openLimitDialog(merchant: MerchantRow) {
    setLimitTarget(merchant);
    setLimitKycTier(merchant.kycTier || "sandbox_tier_1");
    setLimitMinorInput(String(merchant.dailyLimitMinor ?? 10_000_000));
    setLimitReason("");
  }

  async function handleSaveLimits(e: React.FormEvent) {
    e.preventDefault();
    if (!limitTarget) return;
    setLimitSaving(true);
    try {
      const parsedLimit = Number.parseInt(limitMinorInput, 10);
      await apiFetch(`/api/v1/dev/admin/merchants/${limitTarget.id}/limits`, {
        method: "PATCH",
        body: JSON.stringify({
          kycTier: limitKycTier,
          dailyLimitMinor: parsedLimit,
          reason: limitReason,
        }),
      });
      toast.success(`${limitTarget.name} → ${limitKycTier}`);
      setLimitTarget(null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLimitSaving(false);
    }
  }

  function kycLabel(tier: string): string {
    if (tier === "sandbox_tier_2") return t.merchants.tier2;
    if (tier === "sandbox_enterprise") return t.merchants.tierEnterprise;
    return t.merchants.tier1;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.merchants.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.merchants.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => void load()}
            disabled={loading}
          >
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            <span>{t.common.refresh}</span>
          </Button>
          <Button size="sm" asChild>
            <Link href="/merchants/new">
              <Plus className="h-4 w-4" />
              <span>{t.merchants.onboardAction}</span>
            </Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="relative w-full md:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.merchants.searchPlaceholder}
            className="ps-9"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            {MERCHANT_STATUS_FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setStatusFilter(f)}
                className={
                  statusFilter === f
                    ? "whitespace-nowrap shrink-0 rounded-[4px] bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground min-h-[36px]"
                    : "whitespace-nowrap shrink-0 rounded-[4px] px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-secondary min-h-[36px]"
                }
              >
                {f === "all"
                  ? t.merchants.allStatuses
                  : t.merchants[f as "active" | "pending" | "suspended"]}
              </button>
            ))}
          </div>
          <ListGridToggle
            value={viewMode}
            onChange={setViewMode}
            listLabel={t.merchants.listView}
            gridLabel={t.merchants.gridView}
          />
        </div>
      </div>

      {viewMode === "grid" ? (
        filteredMerchants.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredMerchants.map((m) => (
              <Card
                key={m.id}
                className="flex flex-col justify-between transition-shadow hover:shadow-[var(--fluent-shadow-4)]"
              >
                <div className="space-y-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-muted-foreground truncate">
                        {m.id}
                      </p>
                      <h2 className="mt-0.5 truncate text-base font-semibold text-foreground">
                        {m.name}
                      </h2>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold capitalize ${statusTextClass(m.status)}`}
                    >
                      {m.status}
                    </span>
                  </div>

                  <p className="font-display font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                    {formatMinorAmount(m.succeededYerMinor, "YER", locale)}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                    <div>
                      <p>{t.merchants.kycTier}</p>
                      <p className="font-medium text-foreground truncate">
                        {kycLabel(m.kycTier)}
                      </p>
                    </div>
                    <div className="text-end">
                      <p>{t.merchants.dailyLimit}</p>
                      <p className="font-mono font-medium text-foreground tabular-nums">
                        {formatMinorAmount(
                          m.dailyLimitMinor ?? 10_000_000,
                          "YER",
                          locale,
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-xs text-muted-foreground">
                    <span>
                      {m.city} · {m.businessType}
                    </span>
                    <span className="font-mono tabular-nums">
                      {m.paymentCount} {t.merchants.payments}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => openLimitDialog(m)}
                  >
                    <Gauge className="h-3.5 w-3.5" />
                    <span>{t.merchants.adjustLimits}</span>
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/merchants/${m.id}`}>
                      <Settings2 className="h-3.5 w-3.5" />
                      <span>{t.merchants.manage}</span>
                    </Link>
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="py-10 text-center text-sm text-muted-foreground">
              {loading ? t.common.loading : t.merchants.emptySearch}
            </CardContent>
          </Card>
        )
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.merchants.name}</TableHead>
                  <TableHead>{t.merchants.city}</TableHead>
                  <TableHead>{t.merchants.businessType}</TableHead>
                  <TableHead>{t.merchants.status}</TableHead>
                  <TableHead>{t.merchants.kycTier}</TableHead>
                  <TableHead className="text-end">
                    {t.merchants.dailyLimit}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.merchants.payments}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.merchants.yerVolume}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.merchants.action}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredMerchants.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <Link
                        href={`/merchants/${m.id}`}
                        className="font-medium hover:text-primary hover:underline"
                      >
                        {m.name}
                      </Link>
                      <p className="font-mono text-xs text-muted-foreground">
                        {m.id}
                      </p>
                    </TableCell>
                    <TableCell className="text-sm">{m.city}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {m.businessType}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`text-xs font-medium capitalize ${statusTextClass(m.status)}`}
                      >
                        {m.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs font-medium text-foreground">
                      {kycLabel(m.kycTier)}
                    </TableCell>
                    <TableCell className="text-end font-mono text-xs tabular-nums">
                      {formatMinorAmount(
                        m.dailyLimitMinor ?? 10_000_000,
                        "YER",
                        locale,
                      )}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {m.paymentCount}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {formatMinorAmount(m.succeededYerMinor, "YER", locale)}
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openLimitDialog(m)}
                        >
                          <Gauge className="h-3.5 w-3.5" />
                          <span>{t.merchants.adjustLimits}</span>
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => openDialog(m)}
                        >
                          {t.merchants.updateStatus}
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/merchants/${m.id}`}>
                            {t.merchants.manage}
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {!filteredMerchants.length ? (
                  <TableRow>
                    <TableCell
                      colSpan={9}
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      {loading ? t.common.loading : t.merchants.emptySearch}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary" />
            <span>{t.merchants.paymentLinksTitle}</span>
          </CardTitle>
          <CardDescription>{t.merchants.paymentLinksSubtitle}</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t.merchants.linkTitleCol}</TableHead>
                <TableHead>{t.merchants.name}</TableHead>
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
                <TableHead className="text-end">{t.merchants.action}</TableHead>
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
                  <TableCell className="text-sm">{l.merchantName}</TableCell>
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
                  <TableCell>
                    <span
                      className={`text-xs font-medium capitalize ${statusTextClass(l.status)}`}
                    >
                      {l.status}
                    </span>
                  </TableCell>
                  <TableCell className="text-end">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => openLinkDialog(l)}
                    >
                      {l.status === "suspended"
                        ? t.merchants.activateLink
                        : t.merchants.suspendLink}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
              {!paymentLinks.length ? (
                <TableRow>
                  <TableCell
                    colSpan={8}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {loading ? "..." : t.merchants.linkEmpty}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Onboard Merchant Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {locale === "ar" ? "إضافة تاجر جديد" : "Onboard New Merchant"}
            </DialogTitle>
            <DialogDescription>
              {locale === "ar"
                ? "سيتم حفظ التاجر في SQLite وتسجيل عملية الإضافة في التدقيق."
                : "Creates a merchant record in SQLite and records an audit log entry."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="new-mrc-name">{t.merchants.name}</Label>
              <Input
                id="new-mrc-name"
                required
                minLength={3}
                maxLength={100}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Mukalla Coffee Roasters"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-mrc-city">{t.merchants.city}</Label>
                <Input
                  id="new-mrc-city"
                  required
                  value={newCity}
                  onChange={(e) => setNewCity(e.target.value)}
                  placeholder="Sanaa"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-mrc-type">{t.merchants.businessType}</Label>
                <select
                  id="new-mrc-type"
                  value={newBusinessType}
                  onChange={(e) => setNewBusinessType(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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

            <div className="space-y-1.5">
              <Label htmlFor="new-mrc-status">{t.merchants.status}</Label>
              <select
                id="new-mrc-status"
                value={newStatus}
                onChange={(e) =>
                  setNewStatus(e.target.value as "pending" | "active")
                }
                className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="active">{t.merchants.active}</option>
                <option value="pending">{t.merchants.pending}</option>
              </select>
            </div>

            <div className="flex flex-wrap justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                {t.merchants.cancel}
              </Button>
              <Button
                type="submit"
                disabled={creating || newName.trim().length < 3}
              >
                {locale === "ar" ? "إنشاء التاجر" : "Create merchant"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Update Status Dialog */}
      <Dialog
        open={Boolean(selected)}
        onOpenChange={(open) => !open && setSelected(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.merchants.dialogTitle}</DialogTitle>
            <DialogDescription>{t.merchants.dialogDesc}</DialogDescription>
          </DialogHeader>
          {selected ? (
            <form onSubmit={handleSave} className="space-y-4">
              <div className="text-sm">
                <span className="font-medium">{selected.name}</span>
                <span className="mx-1.5 text-muted-foreground">·</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {selected.id}
                </span>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="merchant-status">{t.merchants.newStatus}</Label>
                <select
                  id="merchant-status"
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value)}
                  className="flex h-10 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="active">{t.merchants.active}</option>
                  <option value="pending">{t.merchants.pending}</option>
                  <option value="suspended">{t.merchants.suspended}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="merchant-reason">
                  {t.merchants.reasonLabel}
                </Label>
                <Textarea
                  id="merchant-reason"
                  required
                  minLength={8}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t.merchants.reasonPlaceholder}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setSelected(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={saving || reason.trim().length < 8}
                >
                  {t.merchants.save}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
      {/* Update Payment Link Status Dialog */}
      <Dialog
        open={Boolean(linkTarget)}
        onOpenChange={(open) => !open && setLinkTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.merchants.linkDialogTitle}</DialogTitle>
            <DialogDescription>{t.merchants.linkDialogDesc}</DialogDescription>
          </DialogHeader>
          {linkTarget ? (
            <form onSubmit={handleSaveLinkStatus} className="space-y-4">
              <div className="text-sm">
                <span className="font-medium">{linkTarget.title}</span>
                <span className="mx-1.5 text-muted-foreground">·</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {linkTarget.code}
                </span>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="link-status">{t.merchants.newStatus}</Label>
                <select
                  id="link-status"
                  value={linkNextStatus}
                  onChange={(e) =>
                    setLinkNextStatus(e.target.value as "active" | "suspended")
                  }
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="suspended">{t.merchants.suspended}</option>
                  <option value="active">{t.merchants.active}</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="link-reason">{t.merchants.reasonLabel}</Label>
                <Textarea
                  id="link-reason"
                  required
                  minLength={8}
                  value={linkReason}
                  onChange={(e) => setLinkReason(e.target.value)}
                  placeholder={t.merchants.reasonPlaceholder}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLinkTarget(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={linkSaving || linkReason.trim().length < 8}
                >
                  {t.merchants.save}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>

      {/* Adjust KYC Tier & Daily Limit Dialog */}
      <Dialog
        open={Boolean(limitTarget)}
        onOpenChange={(open) => !open && setLimitTarget(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.merchants.limitsDialogTitle}</DialogTitle>
            <DialogDescription>
              {t.merchants.limitsDialogDesc}
            </DialogDescription>
          </DialogHeader>
          {limitTarget ? (
            <form onSubmit={handleSaveLimits} className="space-y-4">
              <div className="text-sm">
                <span className="font-medium">{limitTarget.name}</span>
                <span className="mx-1.5 text-muted-foreground">·</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {limitTarget.id}
                </span>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="limit-kyc-tier">{t.merchants.kycTier}</Label>
                <select
                  id="limit-kyc-tier"
                  value={limitKycTier}
                  onChange={(e) => setLimitKycTier(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="sandbox_tier_1">{t.merchants.tier1}</option>
                  <option value="sandbox_tier_2">{t.merchants.tier2}</option>
                  <option value="sandbox_enterprise">
                    {t.merchants.tierEnterprise}
                  </option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="limit-minor-input">
                  {t.merchants.dailyLimitMinorLabel}
                </Label>
                <Input
                  id="limit-minor-input"
                  type="number"
                  required
                  min={100000}
                  max={500000000000}
                  step={1000}
                  value={limitMinorInput}
                  onChange={(e) => setLimitMinorInput(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="limit-reason">{t.merchants.reasonLabel}</Label>
                <Textarea
                  id="limit-reason"
                  required
                  minLength={8}
                  value={limitReason}
                  onChange={(e) => setLimitReason(e.target.value)}
                  placeholder={t.merchants.reasonPlaceholder}
                />
              </div>

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setLimitTarget(null)}
                >
                  {t.merchants.cancel}
                </Button>
                <Button
                  type="submit"
                  disabled={limitSaving || limitReason.trim().length < 8}
                >
                  {t.merchants.save}
                </Button>
              </div>
            </form>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function MerchantsPage() {
  return (
    <Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-[8px] border border-border bg-card" />
      }
    >
      <MerchantsContent />
    </Suspense>
  );
}
