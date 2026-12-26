"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Link2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers";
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

interface ProviderOption {
  code: string;
  displayName: string;
  status: string;
}

export default function NewPaymentLinkPage() {
  const router = useRouter();
  const { merchantId, t } = useApp();
  const [providers, setProviders] = React.useState<ProviderOption[]>([]);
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

  React.useEffect(() => {
    fetch("/api/v1/dev/providers", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.providers) setProviders(data.providers);
      })
      .catch(() => {});
  }, []);

  React.useEffect(() => {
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
  }, [currency, interactionMode, providerCode]);

  const handleSubmit = async (e: React.FormEvent) => {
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
      if (data.link?.id) {
        router.push(`/links/${data.link.id}`);
      } else {
        router.push("/links");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/links" className="hover:text-foreground">
              {t.links.heading}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">{t.links.createAction}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.links.createTitle}
          </h1>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/links">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.actions.back}</span>
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary" />
            <span>{t.links.createTitle}</span>
          </CardTitle>
          <CardDescription>{t.links.createDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="new-link-title">{t.links.titleLabel}</Label>
              <Input
                id="new-link-title"
                required
                minLength={3}
                maxLength={80}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t.links.titlePlaceholder}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-link-amount">
                  {t.payments.amountLabel}
                </Label>
                <Input
                  id="new-link-amount"
                  inputMode="numeric"
                  required
                  value={amountMinor}
                  onChange={(e) => setAmountMinor(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-link-currency">
                  {t.payments.currencyLabel}
                </Label>
                <select
                  id="new-link-currency"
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

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-link-provider">
                  {t.payments.providerLabel}
                </Label>
                <select
                  id="new-link-provider"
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
                <Label htmlFor="new-link-mode">{t.payments.modeLabel}</Label>
                <select
                  id="new-link-mode"
                  value={interactionMode}
                  onChange={(e) => setInteractionMode(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="direct_api">direct_api</option>
                  <option value="redirect">redirect</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-link-max">{t.links.maxUsesLabel}</Label>
                <Input
                  id="new-link-max"
                  type="number"
                  min={1}
                  max={10000}
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  placeholder="25"
                  className="font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-link-exp">{t.links.expiresLabel}</Label>
                <Input
                  id="new-link-exp"
                  type="number"
                  min={1}
                  max={365}
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="new-link-desc">{t.links.descLabel}</Label>
              <Input
                id="new-link-desc"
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
                    ? "rounded-[4px] border border-[#c50f1f]/30 bg-[#fde7e9] px-3 py-2.5 text-xs text-[#8e0b16] dark:border-[#f1707b]/30 dark:bg-[#3d1a1e] dark:text-[#f5b4ba]"
                    : "rounded-[4px] border border-[#107c10]/30 bg-[#dff6dd] px-3 py-2.5 text-xs text-[#0b5a0b] dark:border-[#54b054]/30 dark:bg-[#1a331a] dark:text-[#a8e0a8]"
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
              <Button variant="outline" asChild>
                <Link href="/links">{t.actions.cancelAction}</Link>
              </Button>
              <Button
                type="submit"
                disabled={
                  creating ||
                  title.trim().length < 3 ||
                  Boolean(routingPreview?.blockedReason)
                }
              >
                <Plus className="h-4 w-4" />
                <span>{t.links.createAction}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
