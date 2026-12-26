"use client";

import * as React from "react";
import QRCode from "qrcode";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Printer,
  QrCode,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatMinorAmount, statusTextClass } from "@/lib/utils";

interface QrResponse {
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
  expiresInSeconds: number;
  checkoutUrl: string;
  qrPayload: string;
  payable: boolean;
  blockedReason: string | null;
}

interface PaymentQrDialogProps {
  intentId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPaid?: () => void;
}

export function PaymentQrDialog({
  intentId,
  open,
  onOpenChange,
  onPaid,
}: PaymentQrDialogProps) {
  const { locale, t } = useApp();
  const [data, setData] = React.useState<QrResponse | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [mode, setMode] = React.useState<"url" | "uri">("url");
  const [ttl, setTtl] = React.useState(900);
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);
  const [secondsLeft, setSecondsLeft] = React.useState<number>(0);

  const loadQr = React.useCallback(async () => {
    if (!intentId) return;
    setLoading(true);
    setError(null);
    try {
      const origin =
        typeof window !== "undefined" ? window.location.origin : "";
      const qs = new URLSearchParams({
        origin,
        ttl: String(ttl),
      });
      const res = await fetch(
        `/api/v1/dev/payments/${encodeURIComponent(intentId)}/qr?${qs.toString()}`,
        { cache: "no-store" },
      );
      const body = (await res.json().catch(() => ({}))) as QrResponse & {
        message?: string;
      };
      if (!res.ok) {
        throw new Error(body.message || "Failed to generate QR code");
      }
      setData(body);
      setSecondsLeft(
        Math.max(
          0,
          Math.floor((new Date(body.expiresAt).getTime() - Date.now()) / 1000),
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "QR generation failed");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [intentId, ttl]);

  React.useEffect(() => {
    if (open && intentId) {
      void loadQr();
    } else if (!open) {
      setQrDataUrl(null);
      setError(null);
    }
  }, [open, intentId, loadQr]);

  // Generate crisp local PNG data URL whenever payload or mode changes
  React.useEffect(() => {
    if (!data || !data.payable) {
      setQrDataUrl(null);
      return;
    }
    const content = mode === "url" ? data.checkoutUrl : data.qrPayload;
    let active = true;
    QRCode.toDataURL(content, {
      width: 640,
      margin: 2,
      errorCorrectionLevel: "M",
      color: {
        dark: "#0f172a",
        light: "#ffffff",
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl(null);
      });
    return () => {
      active = false;
    };
  }, [data, mode]);

  // Live expiry countdown
  React.useEffect(() => {
    if (!open || !data?.expiresAt || !data.payable) return;
    const tick = () => {
      const next = Math.max(
        0,
        Math.floor((new Date(data.expiresAt).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(next);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [open, data?.expiresAt, data?.payable]);

  // Poll payment intent status so the merchant sees instant confirmation after customer scans & pays
  React.useEffect(() => {
    if (!open || !intentId || !data?.payable) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(
          `/api/v1/dev/payments/${encodeURIComponent(intentId)}`,
          { cache: "no-store" },
        );
        if (!res.ok) return;
        const detail = (await res.json()) as { payment?: { status?: string } };
        const nextStatus = detail.payment?.status;
        if (nextStatus && nextStatus !== data.status) {
          setData((prev) =>
            prev
              ? {
                  ...prev,
                  status: nextStatus,
                  payable:
                    nextStatus === "pending" ||
                    nextStatus === "created" ||
                    nextStatus === "submitted",
                  blockedReason:
                    nextStatus === "succeeded"
                      ? "Payment intent has already been paid."
                      : prev.blockedReason,
                }
              : prev,
          );
          if (nextStatus === "succeeded") {
            toast.success(
              locale === "ar" ? "تم استلام الدفع بنجاح!" : "Payment received!",
            );
            onPaid?.();
          } else if (nextStatus === "unknown" || nextStatus === "failed") {
            onPaid?.();
          }
        }
      } catch {
        // ignore transient polling error
      }
    }, 3500);
    return () => window.clearInterval(timer);
  }, [open, intentId, data?.payable, data?.status, locale, onPaid]);

  const activeValue =
    data && mode === "url" ? data.checkoutUrl : (data?.qrPayload ?? "");
  const expired = Boolean(data?.payable && secondsLeft <= 0);
  const mm = Math.floor(secondsLeft / 60)
    .toString()
    .padStart(2, "0");
  const ss = (secondsLeft % 60).toString().padStart(2, "0");

  const copyPayload = async () => {
    if (!activeValue) return;
    await navigator.clipboard.writeText(activeValue);
    toast.success(
      locale === "ar"
        ? "تم نسخ رابط الدفع"
        : mode === "url"
          ? "Checkout link copied"
          : "Wallet URI copied",
    );
  };

  const downloadPng = () => {
    if (!qrDataUrl || !data) return;
    const link = document.createElement("a");
    link.href = qrDataUrl;
    link.download = `yemenpay-qr-${data.intentId}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md print:border-0 print:shadow-none">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-primary" />
            <span>{t.qr.title}</span>
          </DialogTitle>
          <DialogDescription>{t.qr.subtitle}</DialogDescription>
        </DialogHeader>

        {loading && !data ? (
          <div className="flex h-64 items-center justify-center rounded-[6px] bg-secondary/45 text-sm text-muted-foreground">
            <RefreshCw className="me-2 h-4 w-4 animate-spin" />
            <span>{t.qr.generating}</span>
          </div>
        ) : error ? (
          <div className="space-y-3 rounded-[4px] border border-[#c50f1f]/30 bg-[#fde7e9] p-4 text-sm text-[#8e0b16] dark:border-[#f1707b]/30 dark:bg-[#3d1a1e] dark:text-[#f5b4ba]">
            <p>{error}</p>
            <Button variant="outline" size="sm" onClick={() => void loadQr()}>
              <RefreshCw className="h-3.5 w-3.5" />
              <span>{t.actions.refresh}</span>
            </Button>
          </div>
        ) : data ? (
          <div className="space-y-4">
            {/* Amount & Merchant Summary */}
            <div className="flex items-start justify-between gap-3 rounded-[6px] border border-border bg-secondary/45 p-3.5">
              <div className="min-w-0 space-y-0.5">
                <p className="truncate text-sm font-medium">
                  {data.merchantName}
                </p>
                <p className="font-mono text-xs text-muted-foreground">
                  {data.intentId} · {data.providerCode}
                </p>
              </div>
              <div className="shrink-0 text-end">
                <p className="font-mono text-base font-semibold tabular-nums">
                  {formatMinorAmount(data.amountMinor, data.currency, locale)}
                </p>
                <p
                  className={`text-xs font-medium ${statusTextClass(data.status)}`}
                >
                  {statusLabel(data.status)}
                </p>
              </div>
            </div>

            {data.status === "succeeded" ? (
              <div className="flex flex-col items-center gap-2 rounded-[4px] border border-[#107c10]/30 bg-[#dff6dd] p-6 text-center dark:border-[#54b054]/30 dark:bg-[#1a331a]">
                <CheckCircle2 className="h-10 w-10 text-[#107c10] dark:text-[#54b054]" />
                <p className="font-display text-base font-semibold text-[#0b5a0b] dark:text-[#a8e0a8]">
                  {t.qr.alreadyPaidTitle}
                </p>
                <p className="text-xs text-[#0b5a0b]/85 dark:text-[#92d692]">
                  {t.qr.alreadyPaidDesc}
                </p>
              </div>
            ) : !data.payable ? (
              <div className="flex items-start gap-3 rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] p-4 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <p>{data.blockedReason || t.qr.notPayable}</p>
              </div>
            ) : (
              <>
                {/* Format Toggle & Expiry Selector */}
                <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                  <div className="inline-flex rounded-[4px] border border-border bg-secondary/50 p-0.5">
                    <button
                      type="button"
                      onClick={() => setMode("url")}
                      className={
                        mode === "url"
                          ? "rounded-[3px] bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground shadow-[var(--fluent-shadow-2)] min-h-[32px]"
                          : "rounded-[3px] px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground min-h-[32px]"
                      }
                    >
                      {t.qr.modeUrl}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode("uri")}
                      className={
                        mode === "uri"
                          ? "rounded-[3px] bg-card px-2.5 py-1.5 text-xs font-semibold text-foreground shadow-[var(--fluent-shadow-2)] min-h-[32px]"
                          : "rounded-[3px] px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground min-h-[32px]"
                      }
                    >
                      {t.qr.modeUri}
                    </button>
                  </div>

                  <select
                    aria-label={t.qr.expiryLabel}
                    value={ttl}
                    onChange={(e) => setTtl(Number(e.target.value))}
                    className="h-9 rounded-[4px] border border-input border-b-border-strong bg-card px-2.5 text-xs text-foreground shadow-[var(--fluent-shadow-2)] focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                  >
                    <option value={300}>5 min</option>
                    <option value={900}>15 min</option>
                    <option value={3600}>60 min</option>
                  </select>
                </div>

                {/* High-contrast white QR quiet zone for reliable phone scanning in light & dark modes */}
                <div className="flex flex-col items-center justify-center gap-3 rounded-[8px] border border-border bg-white p-5 shadow-[var(--fluent-shadow-2)]">
                  {qrDataUrl && !expired ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={qrDataUrl}
                      alt={`Payment QR code for ${data.intentId}`}
                      className="h-56 w-56 object-contain sm:h-60 sm:w-60"
                    />
                  ) : expired ? (
                    <div className="flex h-56 w-56 flex-col items-center justify-center gap-2 text-center text-[#242424]">
                      <Clock className="h-8 w-8 text-[#986f0b]" />
                      <p className="text-sm font-medium">{t.qr.expired}</p>
                      <Button
                        size="sm"
                        onClick={() => void loadQr()}
                        className="mt-1"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>{t.qr.regenerate}</span>
                      </Button>
                    </div>
                  ) : (
                    <div className="h-56 w-56 animate-pulse rounded-lg bg-slate-100" />
                  )}

                  <div className="flex items-center gap-1.5 font-mono text-xs text-slate-600 tabular-nums">
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      {expired ? t.qr.expired : `${t.qr.expiresIn} ${mm}:${ss}`}
                    </span>
                  </div>
                </div>

                <p className="text-center text-xs text-muted-foreground">
                  {t.qr.scanHint}
                </p>

                {/* Actions */}
                <div className="grid grid-cols-2 gap-2 print:hidden">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void copyPayload()}
                    disabled={expired}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    <span>{t.actions.copy}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={downloadPng}
                    disabled={!qrDataUrl || expired}
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>{t.qr.downloadPng}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => window.print()}
                    disabled={expired}
                  >
                    <Printer className="h-3.5 w-3.5" />
                    <span>{t.qr.print}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => void loadQr()}
                    disabled={loading}
                  >
                    <RefreshCw
                      className={
                        loading ? "h-3.5 w-3.5 animate-spin" : "h-3.5 w-3.5"
                      }
                    />
                    <span>{t.qr.regenerate}</span>
                  </Button>
                </div>

                <Button asChild className="w-full print:hidden">
                  <a
                    href={data.checkoutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>{t.qr.openCheckout}</span>
                  </a>
                </Button>
              </>
            )}
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
