"use client";

import * as React from "react";
import { useParams, useRouter } from "next/navigation";
import { motion } from "motion/react";
import {
  AlertTriangle,
  ArrowRight,
  Languages,
  Moon,
  ShieldCheck,
  Sun,
  Wallet,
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

interface PublicPaymentLinkPayload {
  link: {
    id: string;
    code: string;
    title: string;
    description: string | null;
    amountMinor: number;
    currency: string;
    interactionMode: string;
    providerCode: string;
    providerDisplayName: string;
    maxUses: number | null;
    usedCount: number;
    expiresAt: string | null;
  };
  merchant: {
    name: string;
    city: string;
  };
  availability: {
    available: boolean;
    effectiveStatus: string;
    reason: string | null;
  };
  isSandbox: boolean;
}

export default function HostedPaymentLinkPage() {
  const params = useParams<{ code: string }>();
  const router = useRouter();
  const { locale, setLocale, resolvedTheme, setTheme, t } = useApp();

  const [data, setData] = React.useState<PublicPaymentLinkPayload | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [customerRef, setCustomerRef] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const checkoutKeyRef = React.useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 16)
      : String(Date.now()),
  );

  React.useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(
      `/api/v1/dev/payment-links/public/${encodeURIComponent(params.code)}`,
      {
        cache: "no-store",
      },
    )
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            typeof body.message === "string"
              ? body.message
              : t.links.unavailableTitle,
          );
        }
        if (active) setData(body as PublicPaymentLinkPayload);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : t.links.unavailableTitle,
          );
          setData(null);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [params.code, t.links.unavailableTitle]);

  const handleCheckout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data?.availability.available) return;
    setSubmitting(true);
    try {
      const res = await fetch(
        `/api/v1/dev/payment-links/public/${encodeURIComponent(data.link.code)}/checkout`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            customerRef,
            checkoutKey: checkoutKeyRef.current,
          }),
        },
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof body.message === "string"
            ? body.message
            : "Could not start checkout session",
        );
      }
      if (body.checkoutUrl) {
        router.push(body.checkoutUrl);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Checkout failed");
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-14 items-center justify-between border-b border-border bg-card px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[6px] bg-primary text-primary-foreground">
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
              <CardContent className="flex h-60 items-center justify-center text-sm text-muted-foreground">
                {t.qr.generating}
              </CardContent>
            </Card>
          ) : error || !data ? (
            <Card>
              <CardHeader className="items-center text-center">
                <AlertTriangle className="mb-2 h-10 w-10 text-[#c50f1f] dark:text-[#f1707b]" />
                <CardTitle>{t.links.unavailableTitle}</CardTitle>
                <CardDescription>
                  {error || t.links.unavailableTitle}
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
                    {t.checkout.payingTo} {data.merchant.name}
                    {data.merchant.city ? ` · ${data.merchant.city}` : ""}
                  </p>
                  <CardTitle className="text-xl">{data.link.title}</CardTitle>
                  {data.link.description ? (
                    <CardDescription>{data.link.description}</CardDescription>
                  ) : null}
                </div>

                <div className="rounded-[6px] border border-border bg-secondary/45 py-4 px-3">
                  <p className="text-xs text-muted-foreground">
                    {t.checkout.amountDue}
                  </p>
                  <p className="mt-1 font-mono text-3xl font-semibold tabular-nums tracking-tight">
                    {formatMinorAmount(
                      data.link.amountMinor,
                      data.link.currency,
                      locale,
                    )}
                  </p>
                </div>
              </CardHeader>

              <CardContent className="space-y-4">
                <div className="space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-muted-foreground">
                      {t.checkout.walletLabel}
                    </span>
                    <span className="font-medium">
                      {data.link.providerDisplayName}
                    </span>
                  </div>
                  {data.link.maxUses !== null ? (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">
                        {t.links.remainingUses}
                      </span>
                      <span className="font-mono tabular-nums">
                        {Math.max(0, data.link.maxUses - data.link.usedCount)} /{" "}
                        {data.link.maxUses}
                      </span>
                    </div>
                  ) : null}
                </div>

                <Separator />

                {!data.availability.available ? (
                  <div className="flex items-start gap-3 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] p-4 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                    <div className="space-y-1">
                      <p className="font-semibold">
                        {t.links.unavailableTitle}
                      </p>
                      <p className="text-xs">{data.availability.reason}</p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleCheckout} className="space-y-4">
                    <div className="space-y-1.5">
                      <Label htmlFor="plink-cust-ref">
                        {t.links.customerRefLabel}
                      </Label>
                      <Input
                        id="plink-cust-ref"
                        value={customerRef}
                        onChange={(e) => setCustomerRef(e.target.value)}
                        placeholder={t.links.customerRefPlaceholder}
                      />
                    </div>

                    <Button
                      type="submit"
                      size="lg"
                      className="w-full"
                      disabled={submitting}
                    >
                      <span>
                        {submitting
                          ? t.links.creatingSession
                          : t.links.proceedPay}
                      </span>
                      <ArrowRight className="h-4 w-4 rtl:rotate-180" />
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
