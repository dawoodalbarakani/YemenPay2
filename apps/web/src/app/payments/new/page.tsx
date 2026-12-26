"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Plus } from "lucide-react";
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

export default function NewPaymentPage() {
  const router = useRouter();
  const { merchantId, locale, t } = useApp();
  const [providers, setProviders] = React.useState<ProviderOption[]>([]);
  const [amountMinor, setAmountMinor] = React.useState("25000");
  const [currency, setCurrency] = React.useState("YER");
  const [providerCode, setProviderCode] = React.useState("kuraimi_sandbox");
  const [interactionMode, setInteractionMode] = React.useState("direct_api");
  const [simulateOutcome, setSimulateOutcome] = React.useState("succeeded");
  const [customerRef, setCustomerRef] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [idempotencyKey, setIdempotencyKey] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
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
    setSubmitting(true);
    try {
      const parsed = Number.parseInt(amountMinor, 10);
      if (!Number.isSafeInteger(parsed) || parsed <= 0) {
        throw new Error(
          locale === "ar"
            ? "أدخل مبلغاً صحيحاً أكبر من صفر بالوحدات الصغرى"
            : "Enter a positive integer minor-unit amount",
        );
      }
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (idempotencyKey.trim()) {
        headers["Idempotency-Key"] = idempotencyKey.trim();
      }
      const res = await fetch("/api/v1/dev/payments", {
        method: "POST",
        headers,
        body: JSON.stringify({
          merchantId,
          amountMinor: parsed,
          currency,
          providerCode,
          interactionMode,
          simulateOutcome,
          customerRef,
          description: description || "Sandbox payment intent",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Failed to create payment intent",
        );
      }
      toast.success(
        data.replayed
          ? locale === "ar"
            ? "تم استرجاع الطلب المتكرر بأمان"
            : "Idempotent request replayed existing intent"
          : locale === "ar"
            ? "تم إنشاء طلب الدفع التجريبي"
            : `Created ${data.payment?.id ?? "payment intent"}`,
      );
      if (data.payment?.id) {
        router.push(`/payments/${data.payment.id}`);
      } else {
        router.push("/payments");
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Create failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/payments" className="hover:text-foreground">
              {t.payments.heading}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">{t.actions.newPayment}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.payments.createTitle}
          </h1>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/payments">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.actions.back}</span>
          </Link>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.payments.createTitle}</CardTitle>
          <CardDescription>{t.payments.createDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-pay-amount">{t.payments.amountLabel}</Label>
                <Input
                  id="new-pay-amount"
                  inputMode="numeric"
                  required
                  value={amountMinor}
                  onChange={(e) => setAmountMinor(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-pay-currency">
                  {t.payments.currencyLabel}
                </Label>
                <select
                  id="new-pay-currency"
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
                <Label htmlFor="new-pay-provider">
                  {t.payments.providerLabel}
                </Label>
                <select
                  id="new-pay-provider"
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
                <Label htmlFor="new-pay-mode">{t.payments.modeLabel}</Label>
                <select
                  id="new-pay-mode"
                  value={interactionMode}
                  onChange={(e) => setInteractionMode(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="direct_api">direct_api</option>
                  <option value="redirect">redirect</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="new-pay-outcome">{t.payments.outcomeLabel}</Label>
              <select
                id="new-pay-outcome"
                value={simulateOutcome}
                onChange={(e) => setSimulateOutcome(e.target.value)}
                className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
              >
                <option value="succeeded">{t.status.succeeded}</option>
                <option value="pending">{t.status.pending}</option>
                <option value="unknown">{t.status.unknown}</option>
                <option value="failed">{t.status.failed}</option>
              </select>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="new-pay-customer">
                  {t.payments.customerLabel}
                </Label>
                <Input
                  id="new-pay-customer"
                  value={customerRef}
                  onChange={(e) => setCustomerRef(e.target.value)}
                  placeholder="CUST-1024"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-pay-idem">
                  {t.payments.idempotencyLabel}
                </Label>
                <Input
                  id="new-pay-idem"
                  value={idempotencyKey}
                  onChange={(e) => setIdempotencyKey(e.target.value)}
                  placeholder="order-1024"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="new-pay-desc">
                {t.payments.descriptionLabel}
              </Label>
              <Input
                id="new-pay-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  locale === "ar"
                    ? "فاتورة متجر تجريبية"
                    : "Sandbox invoice order"
                }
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
                    : `${t.payments.routingReady}: ${routingPreview.selectedProvider?.displayName} (priority ${routingPreview.selectedProvider?.priority})`}
                </p>
                <p className="mt-0.5 text-[11px] opacity-85">
                  {t.payments.noFallbackTag}
                </p>
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="outline" asChild>
                <Link href="/payments">{t.actions.cancelAction}</Link>
              </Button>
              <Button
                type="submit"
                disabled={submitting || Boolean(routingPreview?.blockedReason)}
              >
                <Plus className="h-4 w-4" />
                <span>{t.actions.create}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
