"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import QRCode from "qrcode";
import {
  Copy,
  ExternalLink,
  Link2,
  PauseCircle,
  PlayCircle,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  Settings2,
} from "lucide-react";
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
import {
  buildPaymentLinkCheckoutUrl,
  formatUsageQuota,
} from "@/lib/payment-link-utils";
import {
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";
import {
  filterItemsByQuery,
  normalizeViewMode,
  type ViewMode,
} from "@/lib/view-mode";

interface PaymentLinkRow {
  id: string;
  merchantId: string;
  code: string;
  title: string;
  description: string | null;
  amountMinor: number;
  currency: string;
  interactionMode: string;
  requestedProviderCode: string;
  providerDisplayName: string;
  maxUses: number | null;
  usedCount: number;
  collectedMinor: number;
  status: string;
  effectiveStatus: string;
  available: boolean;
  blockedReason: string | null;
  expiresAt: string | null;
  createdAt: string;
}

interface ProviderOption {
  code: string;
  displayName: string;
  status: string;
}

const LINK_STATUS_FILTERS = [
  "all",
  "active",
  "paused",
  "exhausted",
  "expired",
  "suspended",
] as const;

function PaymentLinksContent() {
  const { merchantId, locale, t } = useApp();
  const searchParams = useSearchParams();
  const [links, setLinks] = React.useState<PaymentLinkRow[]>([]);
  const [providers, setProviders] = React.useState<ProviderOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<string>("all");
  const [viewMode, setViewMode] = React.useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );

  const [createOpen, setCreateOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [amountMinor, setAmountMinor] = React.useState("35000");
  const [currency, setCurrency] = React.useState("YER");
  const [providerCode, setProviderCode] = React.useState("kuraimi_sandbox");
  const [interactionMode, setInteractionMode] = React.useState("direct_api");
  const [maxUses, setMaxUses] = React.useState("");
  const [expiresInDays, setExpiresInDays] = React.useState("30");
  const [creating, setCreating] = React.useState(false);
  const [routingPreview, setRoutingPreview] = React.useState<{
    selectedProvider: {
      code: string;
      displayName: string;
      priority: number;
    } | null;
    blockedReason: string | null;
  } | null>(null);

  const [qrLink, setQrLink] = React.useState<PaymentLinkRow | null>(null);
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);

  const filteredLinks = React.useMemo(
    () =>
      filterItemsByQuery(links, search, statusFilter, (link) => [
        link.title,
        link.code,
        link.providerDisplayName,
        link.requestedProviderCode,
        link.description,
      ]),
    [links, search, statusFilter],
  );

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const [linksRes, provRes] = await Promise.all([
        fetch(
          `/api/v1/dev/payment-links?merchantId=${encodeURIComponent(merchantId)}`,
          { cache: "no-store" },
        ),
        fetch("/api/v1/dev/providers", { cache: "no-store" }),
      ]);
      if (linksRes.ok) {
        const d = await linksRes.json();
        setLinks(d.links ?? []);
      }
      if (provRes.ok) {
        const p = await provRes.json();
        setProviders(p.providers ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!createOpen) return;
    let active = true;
    const qs = new URLSearchParams({
      currency,
      interactionMode,
      requestedProviderCode: providerCode,
    });
    fetch(`/api/v1/dev/routing/preview?${qs.toString()}`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data) setRoutingPreview(data);
      })
      .catch(() => {
        if (active) setRoutingPreview(null);
      });
    return () => {
      active = false;
    };
  }, [createOpen, currency, interactionMode, providerCode]);

  React.useEffect(() => {
    if (!qrLink) {
      setQrDataUrl(null);
      return;
    }
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost:3000";
    const url = buildPaymentLinkCheckoutUrl(origin, qrLink.code);
    QRCode.toDataURL(url, { width: 240, margin: 2 })
      .then((uri) => setQrDataUrl(uri))
      .catch(() => setQrDataUrl(null));
  }, [qrLink]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const parsedAmount = Number.parseInt(amountMinor, 10);
      const res = await fetch("/api/v1/dev/payment-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          title,
          description: description || undefined,
          amountMinor: parsedAmount,
          currency,
          providerCode,
          interactionMode,
          maxUses: maxUses.trim() ? Number.parseInt(maxUses, 10) : null,
          expiresInDays: expiresInDays.trim()
            ? Number.parseInt(expiresInDays, 10)
            : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Failed to create payment link",
        );
      }
      toast.success(data.link?.title ?? "Payment link created");
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      setMaxUses("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setCreating(false);
    }
  };

  const handleToggleStatus = async (link: PaymentLinkRow) => {
    const next = link.status === "active" ? "paused" : "active";
    setBusyId(link.id);
    try {
      const res = await fetch(`/api/v1/dev/payment-links/${link.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantId, status: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string" ? data.message : "Update failed",
        );
      }
      toast.success(`${link.code} → ${next}`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const copyLinkUrl = async (code: string) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const url = buildPaymentLinkCheckoutUrl(origin, code);
    await navigator.clipboard.writeText(url);
    toast.success(locale === "ar" ? "تم نسخ الرابط" : "Payment link copied");
  };

  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.links.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.links.subheading}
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
          <Button size="sm" asChild>
            <Link href="/links/new">
              <Plus className="h-4 w-4" />
              <span>{t.links.createAction}</span>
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
            placeholder={t.links.searchPlaceholder}
            className="ps-9"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0">
            {LINK_STATUS_FILTERS.map((f) => (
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
                {f === "all" ? t.payments.allStatuses : statusLabel(f)}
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
        filteredLinks.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredLinks.map((link) => (
              <Card
                key={link.id}
                className="flex flex-col justify-between transition-shadow hover:shadow-[var(--fluent-shadow-4)]"
              >
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-muted-foreground truncate">
                        /pay/link/{link.code}
                      </p>
                      <h2 className="mt-0.5 text-base font-semibold text-foreground truncate">
                        {link.title}
                      </h2>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold ${statusTextClass(link.effectiveStatus)}`}
                    >
                      {statusLabel(link.effectiveStatus)}
                    </span>
                  </div>

                  <p className="font-display font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                    {formatMinorAmount(link.amountMinor, link.currency, locale)}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-xs text-muted-foreground">
                    <div>
                      <p>{locale === "ar" ? "المزود" : "Provider"}</p>
                      <p className="font-medium text-foreground truncate">
                        {link.providerDisplayName}
                      </p>
                    </div>
                    <div className="text-end">
                      <p>{t.links.usesLabel}</p>
                      <p className="font-mono font-medium text-foreground tabular-nums">
                        {formatUsageQuota(
                          link.usedCount,
                          link.maxUses,
                          t.links.unlimited,
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 min-h-[32px] px-2 text-xs whitespace-nowrap"
                      aria-label={`${t.links.shareQr} ${link.title}`}
                      onClick={() => setQrLink(link)}
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>{t.links.shareQr}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      title={t.links.copyUrl}
                      aria-label={`${t.links.copyUrl} ${link.title}`}
                      onClick={() => void copyLinkUrl(link.code)}
                    >
                      <Copy className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/links/${link.id}`}>
                      <Settings2 className="h-3.5 w-3.5" />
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
              {loading ? "..." : t.links.empty}
            </CardContent>
          </Card>
        )
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-primary" />
              <span>{t.links.heading}</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="px-3">{t.links.titleLabel}</TableHead>
                  <TableHead className="px-3">
                    {locale === "ar" ? "المبلغ" : "Amount"}
                  </TableHead>
                  <TableHead className="px-3">
                    {locale === "ar" ? "المزود" : "Provider"}
                  </TableHead>
                  <TableHead className="px-3 text-end">
                    {t.links.usesLabel}
                  </TableHead>
                  <TableHead className="px-3 text-end">
                    {t.links.collectedLabel}
                  </TableHead>
                  <TableHead className="px-3">
                    {locale === "ar" ? "الحالة" : "Status"}
                  </TableHead>
                  <TableHead className="px-3 text-end">
                    {locale === "ar" ? "إجراءات" : "Actions"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredLinks.map((link) => (
                  <TableRow key={link.id}>
                    <TableCell className="px-3">
                      <p className="font-medium text-sm">{link.title}</p>
                      <p className="font-mono text-xs text-muted-foreground">
                        /pay/link/{link.code}
                      </p>
                      {link.expiresAt ? (
                        <p className="font-mono text-[11px] text-muted-foreground">
                          {formatDateTime(link.expiresAt, locale)}
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell className="px-3 font-mono font-medium tabular-nums">
                      {formatMinorAmount(
                        link.amountMinor,
                        link.currency,
                        locale,
                      )}
                    </TableCell>
                    <TableCell className="px-3 text-xs">
                      <p className="font-medium">{link.providerDisplayName}</p>
                      <p className="font-mono text-muted-foreground">
                        {link.interactionMode}
                      </p>
                    </TableCell>
                    <TableCell className="px-3 text-end font-mono text-xs tabular-nums">
                      {formatUsageQuota(
                        link.usedCount,
                        link.maxUses,
                        t.links.unlimited,
                      )}
                    </TableCell>
                    <TableCell className="px-3 text-end font-mono font-medium tabular-nums">
                      {formatMinorAmount(
                        link.collectedMinor,
                        link.currency,
                        locale,
                      )}
                    </TableCell>
                    <TableCell
                      className={`px-3 text-xs font-medium ${statusTextClass(link.effectiveStatus)}`}
                    >
                      {statusLabel(link.effectiveStatus)}
                    </TableCell>
                    <TableCell className="px-3 text-end">
                      <div className="inline-flex flex-nowrap items-center justify-end gap-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 min-h-[32px] px-2.5 text-xs whitespace-nowrap"
                          aria-label={`${t.links.shareQr} ${link.title}`}
                          onClick={() => setQrLink(link)}
                        >
                          <QrCode className="h-3.5 w-3.5" />
                          <span>{t.links.shareQr}</span>
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title={t.links.copyUrl}
                          aria-label={`${t.links.copyUrl} ${link.title}`}
                          onClick={() => void copyLinkUrl(link.code)}
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          title={t.links.openLink}
                          aria-label={`${t.links.openLink} ${link.title}`}
                          asChild
                        >
                          <a
                            href={`/pay/link/${encodeURIComponent(link.code)}`}
                          >
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                        </Button>
                        {link.status !== "suspended" ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 min-h-[32px] px-2 text-xs whitespace-nowrap"
                            disabled={busyId === link.id}
                            onClick={() => void handleToggleStatus(link)}
                          >
                            {link.status === "active" ? (
                              <>
                                <PauseCircle className="h-3.5 w-3.5" />
                                <span>{t.links.pause}</span>
                              </>
                            ) : (
                              <>
                                <PlayCircle className="h-3.5 w-3.5" />
                                <span>{t.links.resume}</span>
                              </>
                            )}
                          </Button>
                        ) : null}
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-8 min-h-[32px] px-2.5 text-xs whitespace-nowrap"
                          asChild
                        >
                          <Link href={`/links/${link.id}`}>
                            {t.actions.manage}
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {!filteredLinks.length ? (
                  <TableRow>
                    <TableCell
                      colSpan={7}
                      className="py-10 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : t.links.empty}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Create Link Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.links.createTitle}</DialogTitle>
            <DialogDescription>{t.links.createDesc}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="plink-title">{t.links.titleLabel}</Label>
              <Input
                id="plink-title"
                required
                minLength={3}
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.links.titlePlaceholder}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="plink-amount">{t.payments.amountLabel}</Label>
                <Input
                  id="plink-amount"
                  inputMode="numeric"
                  required
                  value={amountMinor}
                  onChange={(e) => setAmountMinor(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plink-currency">
                  {t.payments.currencyLabel}
                </Label>
                <select
                  id="plink-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="YER">YER</option>
                  <option value="USD">USD</option>
                  <option value="SAR">SAR</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="plink-provider">
                  {t.payments.providerLabel}
                </Label>
                <select
                  id="plink-provider"
                  value={providerCode}
                  onChange={(e) => setProviderCode(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  {providers.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.displayName}
                      {p.status !== "active" ? " (inactive)" : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plink-mode">{t.payments.modeLabel}</Label>
                <select
                  id="plink-mode"
                  value={interactionMode}
                  onChange={(e) => setInteractionMode(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="direct_api">direct_api</option>
                  <option value="redirect">redirect</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="plink-max">{t.links.maxUsesLabel}</Label>
                <Input
                  id="plink-max"
                  type="number"
                  min={1}
                  max={10000}
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  placeholder="25"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="plink-exp">{t.links.expiresLabel}</Label>
                <Input
                  id="plink-exp"
                  type="number"
                  min={1}
                  max={365}
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="plink-desc">{t.links.descLabel}</Label>
              <Input
                id="plink-desc"
                maxLength={240}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t.links.descPlaceholder}
              />
            </div>

            {routingPreview ? (
              <div
                className={
                  routingPreview.blockedReason
                    ? "rounded-[4px] border border-[#c50f1f]/30 bg-[#fde7e9] px-3 py-2 text-xs text-[#8e0b16] dark:border-[#f1707b]/30 dark:bg-[#3d1a1e] dark:text-[#f5b4ba]"
                    : "rounded-[4px] border border-[#107c10]/30 bg-[#dff6dd] px-3 py-2 text-xs text-[#0b5a0b] dark:border-[#54b054]/30 dark:bg-[#1a331a] dark:text-[#a8e0a8]"
                }
              >
                <p className="font-medium">
                  {routingPreview.blockedReason
                    ? `${t.payments.routingBlocked}: ${routingPreview.blockedReason}`
                    : `${t.payments.routingReady}: ${routingPreview.selectedProvider?.displayName}`}
                </p>
                <p className="mt-0.5 text-[11px] opacity-85">
                  {t.payments.noFallbackTag}
                </p>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                {t.actions.close}
              </Button>
              <Button
                type="submit"
                disabled={
                  creating ||
                  title.trim().length < 3 ||
                  Boolean(routingPreview?.blockedReason)
                }
              >
                {t.links.createAction}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Shareable QR Dialog */}
      <Dialog
        open={Boolean(qrLink)}
        onOpenChange={(open) => {
          if (!open) setQrLink(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t.links.qrTitle}</DialogTitle>
            <DialogDescription>{t.links.qrSubtitle}</DialogDescription>
          </DialogHeader>
          {qrLink ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-3 rounded-[6px] border border-border bg-secondary/45 p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">
                    {qrLink.title}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">
                    {qrLink.providerDisplayName}
                  </p>
                </div>
                <p className="shrink-0 font-mono text-sm font-semibold tabular-nums">
                  {formatMinorAmount(
                    qrLink.amountMinor,
                    qrLink.currency,
                    locale,
                  )}
                </p>
              </div>

              {qrDataUrl ? (
                <div className="flex justify-center rounded-[8px] border border-border bg-white p-4">
                  <img
                    src={qrDataUrl}
                    alt={`QR code for ${qrLink.title}`}
                    width={240}
                    height={240}
                    className="h-56 w-56"
                  />
                </div>
              ) : null}

              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void copyLinkUrl(qrLink.code)}
                >
                  <Copy className="h-4 w-4" />
                  <span>{t.links.copyUrl}</span>
                </Button>
                <Button type="button" asChild>
                  <a href={`/pay/link/${encodeURIComponent(qrLink.code)}`}>
                    <ExternalLink className="h-4 w-4" />
                    <span>{t.links.openLink}</span>
                  </a>
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function PaymentLinksPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-[8px] border border-border bg-card" />
      }
    >
      <PaymentLinksContent />
    </React.Suspense>
  );
}
