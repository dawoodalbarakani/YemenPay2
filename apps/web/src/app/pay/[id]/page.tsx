"use client";

import * as React from "react";
import { useParams, useSearchParams } from "next/navigation";
import { motion } from "motion/react";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Languages,
  Moon,
  Printer,
  ShieldCheck,
  Sun,
  Wallet,
  XCircle,
} from "lucide-react";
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
import { Separator } from "@/components/ui/separator";
import { formatMinorAmount } from "@/lib/utils";
import { buildReceiptSummary, formatReceiptText } from "@/lib/receipt-utils";

interface CheckoutSummary {
  intentId: string;
  merchantName: string;
  merchantCity: string;
  description: string | null;
  amountMinor: number;
  currency: string;
  status: string;
  providerCode: string;
  providerDisplayName: string;
  providerReference: string | null;
  expiresAt: string;
  isSandbox: boolean;
}

function CheckoutContent() {
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const token = searchParams.get("t") ?? "";
  const { locale, setLocale, resolvedTheme, setTheme, t } = useApp();

  const [data, setData] = React.useState<CheckoutSummary | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = React.useState(0);
  const [payerRef, setPayerRef] = React.useState("");
  const [simulateOutcome, setSimulateOutcome] = React.useState("succeeded");
  const [submitting, setSubmitting] = React.useState(false);

  const loadCheckout = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    if (!token) {
      setError(t.checkout.invalidDesc);
      setLoading(false);
      return;
    }
    try {
      const res = await fetch(
        `/api/v1/dev/checkout/${encodeURIComponent(params.id)}?t=${encodeURIComponent(token)}`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as CheckoutSummary & {
        message?: string;
      };
      if (!res.ok) {
        throw new Error(body.message || t.checkout.invalidDesc);
      }
      setData(body);
      setSecondsLeft(
        Math.max(
          0,
          Math.floor((new Date(body.expiresAt).getTime() - Date.now()) / 1000),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : t.checkout.invalidDesc);
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [params.id, token, t.checkout.invalidDesc]);

  React.useEffect(() => {
    void loadCheckout();
  }, [loadCheckout]);

  React.useEffect(() => {
    if (!data?.expiresAt || data.status === "succeeded") return;
    const timer = window.setInterval(() => {
      setSecondsLeft(
        Math.max(
          0,
          Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000),
        ),
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [data?.expiresAt, data?.status]);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/v1/dev/checkout/${encodeURIComponent(data.intentId)}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            token,
            payerRef,
            simulateOutcome,
          }),
        },
      );
      const result = (await res.json().catch(() => ({}))) as {
        status?: string;
        providerReference?: string | null;
        message?: string;
      };
      if (!res.ok) {
        throw new Error(result.message || "Payment could not be confirmed");
      }
      setData((prev) =>
        prev
          ? {
              ...prev,
              status: result.status || "succeeded",
              providerReference:
                result.providerReference ?? prev.providerReference,
            }
          : prev,
      );
      if (result.status === "succeeded") {
        toast.success(t.checkout.paidTitle);
      } else if (result.status === "unknown") {
        toast.warning(t.checkout.unknownTitle);
      } else {
        toast.error(t.checkout.failedTitle);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Confirmation failed");
    } finally {
      setSubmitting(false);
    }
  };

  const receipt = React.useMemo(() => {
    if (!data || data.status !== "succeeded") return null;
    return buildReceiptSummary({
      intentId: data.intentId,
      merchantName: data.merchantName,
      merchantCity: data.merchantCity,
      providerDisplayName: data.providerDisplayName,
      providerReference: data.providerReference,
      amountFormatted: formatMinorAmount(
        data.amountMinor,
        data.currency,
        locale,
      ),
      currency: data.currency,
      description: data.description,
      payerRef,
    });
  }, [data, locale, payerRef]);

  const copyReceipt = async () => {
    if (!receipt) return;
    await navigator.clipboard.writeText(formatReceiptText(receipt));
    toast.success(t.checkout.receiptCopied);
  };

  const mm = Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, "0");
  const ss = (secondsLeft % 60).toString().padStart(2, "0");
  const expired = Boolean(
    data && data.status !== "succeeded" && secondsLeft <= 0,
  );
  const canConfirm = Boolean(
    data &&
    !expired &&
    ["pending", "created", "submitted"].includes(data.status),
  );

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <Wallet className="h-4 w-4" />
          </div>
          <span className="font-display text-sm font-semibold">{t.brand}</span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setLocale(locale === "en" ? "ar" : "en")}
          >
            <Languages className="h-4 w-4" />
            <span>{t.actions.switchLang}</span>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={
              resolvedTheme === "dark"
                ? t.actions.lightMode
                : t.actions.darkMode
            }
            onClick={() =>
              setTheme(resolvedTheme === "dark" ? "light" : "dark")
            }
          >
            {resolvedTheme === "dark" ? (
              <Sun className="h-4 w-4" />
            ) : (
              <Moon className="h-4 w-4" />
            )}
          </Button>
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22 }}
          className="w-full max-w-md"
        >
          {loading ? (
            <Card>
              <CardContent className="flex h-64 items-center justify-center text-sm text-muted-foreground">
                {t.qr.generating}
              </CardContent>
            </Card>
          ) : error || !data ? (
            <Card>
              <CardHeader className="items-center text-center">
                <XCircle className="mb-2 h-10 w-10 text-[#c50f1f] dark:text-[#f1707b]" />
                <CardTitle>{t.checkout.invalidTitle}</CardTitle>
                <CardDescription>
                  {error || t.checkout.invalidDesc}
                </CardDescription>
              </CardHeader>
            </Card>
          ) : (
            <Card>
              <CardHeader className="space-y-3 text-center">
                <p className="text-xs font-medium text-muted-foreground">
                  {t.checkout.sandboxBadge}
                </p>
                <div className="space-y-1">
                  <p className="text-xs text-muted-foreground">
                    {t.checkout.payingTo}
                  </p>
                  <CardTitle className="text-xl">{data.merchantName}</CardTitle>
                  {data.merchantCity ? (
                    <p className="text-xs text-muted-foreground">
                      {data.merchantCity}
                    </p>
                  ) : null}
                </div>

                <div className="rounded-[6px] border border-border bg-secondary/45 py-4 px-3">
                  <p className="text-xs text-muted-foreground">
                    {t.checkout.amountDue}
                  </p>
                  <p className="mt-1 font-mono text-3xl font-semibold tabular-nums tracking-tight">
                    {formatMinorAmount(data.amountMinor, data.currency, locale)}
                  </p>
                  {data.description ? (
                    <p className="mt-1.5 text-xs text-muted-foreground">
                      {data.description}
                    </p>
                  ) : null}
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.checkout.walletLabel}
                    </span>
                    <span className="font-medium">
                      {data.providerDisplayName}
                    </span>
                  </div>
                  {data.providerReference ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {t.checkout.referenceLabel}
                      </span>
                      <span className="font-mono">
                        {data.providerReference}
                      </span>
                    </div>
                  ) : null}
                  {data.status !== "succeeded" ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {t.qr.expiresIn}
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                        <Clock className="h-3 w-3" />
                        {expired ? t.qr.expired : `${mm}:${ss}`}
                      </span>
                    </div>
                  ) : null}
                </div>

                <Separator />

                {data.status === "succeeded" ? (
                  <div className="space-y-3">
                    <div className="flex flex-col items-center gap-2 rounded-[4px] border border-[#107c10]/30 bg-[#dff6dd] p-4 text-center dark:border-[#54b054]/30 dark:bg-[#1a331a]">
                      <CheckCircle2 className="h-9 w-9 text-[#107c10] dark:text-[#54b054]" />
                      <p className="font-display text-base font-semibold text-[#0b5a0b] dark:text-[#a8e0a8]">
                        {t.checkout.paidTitle}
                      </p>
                      <p className="text-xs text-[#0b5a0b]/85 dark:text-[#92d692]">
                        {t.checkout.paidDesc}
                      </p>
                    </div>
                    {receipt ? (
                      <div className="space-y-2 rounded-[4px] border border-border bg-secondary/40 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2 font-medium">
                          <span>{t.checkout.receiptTitle}</span>
                          <span className="font-mono text-primary">
                            {receipt.receiptNumber}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-muted-foreground">
                            {t.checkout.intentLabel}
                          </span>
                          <span className="font-mono">{receipt.intentId}</span>
                        </div>
                        {receipt.maskedPayerRef ? (
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-muted-foreground">
                              {t.checkout.payerRefLabel}
                            </span>
                            <span className="font-mono">
                              {receipt.maskedPayerRef}
                            </span>
                          </div>
                        ) : null}
                        <div className="flex flex-wrap gap-2 pt-1 print:hidden">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="flex-1"
                            onClick={() => void copyReceipt()}
                          >
                            <Copy className="h-3.5 w-3.5" />
                            <span>{t.checkout.copyReceipt}</span>
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="flex-1"
                            onClick={() => window.print()}
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>{t.checkout.printReceipt}</span>
                          </Button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : data.status === "unknown" ? (
                  <div className="flex items-start gap-3 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] p-4 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="space-y-1">
                      <p className="font-semibold">{t.checkout.unknownTitle}</p>
                      <p className="text-xs">{t.checkout.unknownDesc}</p>
                    </div>
                  </div>
                ) : data.status === "failed" || data.status === "cancelled" ? (
                  <div className="flex items-start gap-3 rounded-[4px] border border-[#c50f1f]/30 bg-[#fde7e9] p-4 text-sm text-[#8e0b16] dark:border-[#f1707b]/30 dark:bg-[#3d1a1e] dark:text-[#f5b4ba]">
                    <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="space-y-1">
                      <p className="font-semibold">{t.checkout.failedTitle}</p>
                      <p className="text-xs">{t.checkout.failedDesc}</p>
                    </div>
                  </div>
                ) : expired ? (
                  <div className="flex items-start gap-3 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] p-4 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
                    <Clock className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="space-y-1">
                      <p className="font-semibold">{t.checkout.invalidTitle}</p>
                      <p className="text-xs">{t.checkout.invalidDesc}</p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleConfirm} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="checkout-payer">
                        {t.checkout.payerRefLabel}
                      </Label>
                      <Input
                        id="checkout-payer"
                        value={payerRef}
                        onChange={(e) => setPayerRef(e.target.value)}
                        placeholder={t.checkout.payerRefPlaceholder}
                      />
                    </div>

                    <div className="space-y-1.5">
                      <Label htmlFor="checkout-outcome">
                        {t.checkout.outcomeLabel}
                      </Label>
                      <select
                        id="checkout-outcome"
                        value={simulateOutcome}
                        onChange={(e) => setSimulateOutcome(e.target.value)}
                        className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <option value="succeeded">{t.status.succeeded}</option>
                        <option value="unknown">{t.status.unknown}</option>
                        <option value="failed">{t.status.failed}</option>
                      </select>
                    </div>

                    <Button
                      type="submit"
                      size="lg"
                      className="w-full"
                      disabled={submitting || !canConfirm}
                    >
                      {submitting
                        ? t.checkout.processing
                        : `${t.checkout.confirmPay} · ${formatMinorAmount(
                            data.amountMinor,
                            data.currency,
                            locale,
                          )}`}
                    </Button>

                    <div className="flex items-center justify-center gap-1.5 text-[11px] text-muted-foreground">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      <span>{t.checkout.noFallback}</span>
                    </div>
                  </form>
                )}
              </CardContent>
            </Card>
          )}
        </motion.div>
      </main>
    </div>
  );
}

export default function ScanToPayPage() {
  return (
    <React.Suspense
      fallback={
        <div className="flex min-h-dvh items-center justify-center bg-background text-sm text-muted-foreground">
          Loading checkout…
        </div>
      }
    >
      <CheckoutContent />
    </React.Suspense>
  );
}
