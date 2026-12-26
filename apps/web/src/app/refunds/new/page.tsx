"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, RotateCcw } from "lucide-react";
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
import { formatMinorAmount } from "@/lib/utils";

interface PaymentOption {
  id: string;
  amountMinor: number;
  currency: string;
  status: string;
  providerCode: string | null;
  customerRef: string | null;
  description: string | null;
}

function NewRefundContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { merchantId, locale, t } = useApp();
  const [payments, setPayments] = React.useState<PaymentOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [selectedIntentId, setSelectedIntentId] = React.useState<string>(
    searchParams.get("paymentIntentId") ?? "",
  );
  const [amountMinor, setAmountMinor] = React.useState("");
  const [reason, setReason] = React.useState("");
  const [simulateOutcome, setSimulateOutcome] = React.useState<string>("succeeded");
  const [submitting, setSubmitting] = React.useState(false);

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    fetch(`/api/v1/dev/payments?merchantId=${encodeURIComponent(merchantId)}&status=succeeded`, {
      cache: "no-store",
    })
      .then((res) => (res.ok ? res.json() : { payments: [] }))
      .then((data) => {
        if (!active) return;
        const list = (data.payments ?? []) as PaymentOption[];
        setPayments(list);
        if (!selectedIntentId && list.length > 0) {
          const first = list[0]!;
          setSelectedIntentId(first.id);
          setAmountMinor(String(first.amountMinor));
        } else if (selectedIntentId) {
          const matched = list.find((p) => p.id === selectedIntentId);
          if (matched) setAmountMinor(String(matched.amountMinor));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [merchantId, selectedIntentId]);

  const selectedPayment = payments.find((p) => p.id === selectedIntentId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedIntentId) return;
    setSubmitting(true);
    try {
      const parsedAmount = Number.parseInt(amountMinor, 10);
      if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
        throw new Error(
          locale === "ar"
            ? "أدخل مبلغ استرداد صحيحاً أكبر من صفر"
            : "Enter a positive integer minor-unit amount",
        );
      }

      const res = await fetch("/api/v1/dev/refunds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          paymentIntentId: selectedIntentId,
          amountMinor: parsedAmount,
          reason,
          simulateOutcome,
          merchantId,
        }),
      });

      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json.message === "string" ? json.message : "Failed to issue refund",
        );
      }

      toast.success(
        locale === "ar"
          ? "تم تسجيل طلب الاسترداد التجريبي"
          : `Refund ${json.refund?.id ?? ""} issued successfully`,
      );
      router.push(`/refunds/${json.refund?.id ?? ""}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to issue refund");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/refunds" className="hover:text-foreground">
              {t.refunds.heading}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">{t.refunds.newTitle}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.refunds.newTitle}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t.refunds.newDesc}
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/refunds">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.actions.back}</span>
          </Link>
        </Button>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <RotateCcw className="h-4 w-4 text-primary" />
            <span>{t.refunds.dialogTitle}</span>
          </CardTitle>
          <CardDescription>{t.refunds.dialogDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="rf-intent">{t.refunds.selectPaymentIntent}</Label>
              <select
                id="rf-intent"
                value={selectedIntentId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setSelectedIntentId(nextId);
                  const p = payments.find((x) => x.id === nextId);
                  if (p) setAmountMinor(String(p.amountMinor));
                }}
                className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
              >
                {payments.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.id} — {formatMinorAmount(p.amountMinor, p.currency, locale)} ({p.providerCode}) {p.description ? `· ${p.description}` : ""}
                  </option>
                ))}
              </select>
              {!loading && payments.length === 0 ? (
                <p className="text-xs text-[#c50f1f] dark:text-[#f1707b]">
                  {t.refunds.noEligibleIntents}
                </p>
              ) : null}
            </div>

            {selectedPayment ? (
              <div className="rounded-[4px] border border-border bg-secondary/35 p-3 text-xs space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{t.refunds.linkedPayment}</span>
                  <span className="font-mono font-medium">{selectedPayment.id}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">{locale === "ar" ? "المبلغ الأصلي" : "Original Amount"}</span>
                  <span className="font-mono font-semibold tabular-nums">
                    {formatMinorAmount(selectedPayment.amountMinor, selectedPayment.currency, locale)}
                  </span>
                </div>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="rf-amount">{t.refunds.amountLabel}</Label>
                <Input
                  id="rf-amount"
                  inputMode="numeric"
                  required
                  value={amountMinor}
                  onChange={(e) => setAmountMinor(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="rf-outcome">{t.refunds.simulateOutcomeLabel}</Label>
                <select
                  id="rf-outcome"
                  value={simulateOutcome}
                  onChange={(e) => setSimulateOutcome(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="succeeded">{t.status.succeeded}</option>
                  <option value="unknown">{t.status.unknown}</option>
                  <option value="failed">{t.status.failed}</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="rf-reason">{t.refunds.reasonLabel}</Label>
              <Input
                id="rf-reason"
                required
                minLength={5}
                maxLength={240}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t.refunds.reasonPlaceholder}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="outline" asChild>
                <Link href="/refunds">{t.actions.cancelAction}</Link>
              </Button>
              <Button
                type="submit"
                disabled={
                  submitting ||
                  payments.length === 0 ||
                  !selectedIntentId ||
                  reason.trim().length < 5
                }
              >
                {t.refunds.issueAction}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}

export default function NewRefundPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-[8px] border border-border bg-card" />
      }
    >
      <NewRefundContent />
    </React.Suspense>
  );
}
