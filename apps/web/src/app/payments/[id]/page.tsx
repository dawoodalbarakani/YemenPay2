"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Copy, QrCode, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { PaymentQrDialog } from "@/components/payment-qr-dialog";
import { useApp } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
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
import { buildReceiptSummary, formatReceiptText } from "@/lib/receipt-utils";

interface PaymentDetail {
  payment: {
    id: string;
    merchantId: string;
    idempotencyKey: string;
    amountMinor: number;
    currency: string;
    status: string;
    description: string | null;
    interactionMode: string;
    requestedProviderCode: string | null;
    customerRef: string | null;
    createdAt: string;
    updatedAt: string;
  };
  merchant: { id: string; name: string } | null;
  attempts: Array<{
    id: string;
    providerCode: string;
    attemptNumber: number;
    status: string;
    providerReference: string | null;
    failureCode: string | null;
    failureMessage: string | null;
    createdAt: string;
  }>;
  refunds?: Array<{
    id: string;
    paymentAttemptId: string;
    providerCode: string;
    amountMinor: number;
    currency: string;
    status: string;
    reason: string;
    providerRefundRef: string | null;
    failureMessage: string | null;
    createdAt: string;
  }>;
  refundSummary?: {
    refundedMinor: number;
    reservedRefundMinor: number;
    refundableMinor: number;
  };
  disputes?: Array<{
    id: string;
    reasonCode: string;
    amountMinor: number;
    currency: string;
    status: string;
    dueBy: string | null;
    createdAt: string;
    evidence?: Array<{ id: string }>;
  }>;
  journalEntries: Array<{
    id: string;
    memo: string;
    currency: string;
    createdAt: string;
    lines: Array<{
      id: string;
      accountCode: string;
      accountLabel: string;
      direction: string;
      amountMinor: number;
      currency: string;
    }>;
  }>;
}

export default function PaymentDetailPage() {
  const params = useParams<{ id: string }>();
  const { locale, t } = useApp();
  const [detail, setDetail] = React.useState<PaymentDetail | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [cancelling, setCancelling] = React.useState(false);
  const [retryOpen, setRetryOpen] = React.useState(false);
  const [retryOutcome, setRetryOutcome] = React.useState("succeeded");
  const [retrying, setRetrying] = React.useState(false);
  const [qrOpen, setQrOpen] = React.useState(false);
  const [refundOpen, setRefundOpen] = React.useState(false);
  const [refundAmount, setRefundAmount] = React.useState("");
  const [refundReason, setRefundReason] = React.useState("");
  const [refundOutcome, setRefundOutcome] = React.useState("succeeded");
  const [refunding, setRefunding] = React.useState(false);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/v1/dev/payments/${params.id}`, {
        cache: "no-store",
      });
      if (res.ok) {
        setDetail((await res.json()) as PaymentDetail);
      } else {
        setDetail(null);
      }
    } finally {
      setLoading(false);
    }
  }, [params.id]);

  React.useEffect(() => {
    void load();
  }, [load]);

  const handleCancel = async () => {
    setCancelling(true);
    try {
      const res = await fetch(`/api/v1/dev/payments/${params.id}/cancel`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Cannot cancel payment intent",
        );
      }
      toast.success(
        locale === "ar" ? "تم إلغاء طلب الدفع" : "Payment intent cancelled",
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Cancel failed");
    } finally {
      setCancelling(false);
    }
  };

  const handleRetry = async (e: React.FormEvent) => {
    e.preventDefault();
    setRetrying(true);
    try {
      const res = await fetch(`/api/v1/dev/payments/${params.id}/retry`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulateOutcome: retryOutcome }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Retry refused by safety guard",
        );
      }
      toast.success(
        locale === "ar"
          ? `تم إنشاء المحاولة رقم #${data.attemptNumber}`
          : `Created retry attempt #${data.attemptNumber} (${data.status})`,
      );
      setRetryOpen(false);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setRetrying(false);
    }
  };

  const handleRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(refundAmount);
    if (!Number.isSafeInteger(parsed) || parsed <= 0) {
      toast.error(
        locale === "ar"
          ? "أدخل مبلغاً صحيحاً بالوحدات الصغرى"
          : "Enter a positive integer amount in minor units",
      );
      return;
    }
    setRefunding(true);
    try {
      const res = await fetch(`/api/v1/dev/payments/${params.id}/refunds`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amountMinor: parsed,
          reason: refundReason,
          simulateOutcome: refundOutcome,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Refund request failed",
        );
      }
      toast.success(
        locale === "ar"
          ? `تم تسجيل الاسترداد ${data.refund?.id ?? ""} (${data.refund?.status ?? ""})`
          : `Refund ${data.refund?.id ?? ""} recorded (${data.refund?.status ?? ""})`,
      );
      setRefundOpen(false);
      setRefundAmount("");
      setRefundReason("");
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Refund failed");
    } finally {
      setRefunding(false);
    }
  };

  const handleCopyReceipt = async () => {
    if (!detail || detail.payment.status !== "succeeded") return;
    const latestAttempt = detail.attempts[0];
    const summary = buildReceiptSummary({
      intentId: detail.payment.id,
      merchantName: detail.merchant?.name ?? detail.payment.merchantId,
      providerDisplayName:
        latestAttempt?.providerCode ??
        detail.payment.requestedProviderCode ??
        "sandbox",
      providerReference: latestAttempt?.providerReference,
      amountFormatted: formatMinorAmount(
        detail.payment.amountMinor,
        detail.payment.currency,
        locale,
      ),
      currency: detail.payment.currency,
      description: detail.payment.description,
      payerRef: detail.payment.customerRef,
      timestampIso: detail.payment.updatedAt,
    });
    await navigator.clipboard.writeText(formatReceiptText(summary));
    toast.success(t.checkout.receiptCopied);
  };

  if (loading) {
    return <div className="h-48 animate-pulse rounded-xl bg-secondary/60" />;
  }

  if (!detail) {
    return (
      <div className="space-y-4">
        <Link
          href="/payments"
          className="inline-flex items-center gap-1.5 text-sm text-primary hover:underline"
        >
          <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
          <span>{t.actions.back}</span>
        </Link>
        <p className="text-sm text-muted-foreground">
          {locale === "ar"
            ? "طلب الدفع غير موجود."
            : "Payment intent not found."}
        </p>
      </div>
    );
  }

  const { payment } = detail;
  const refundableMinor = detail.refundSummary?.refundableMinor ?? 0;
  const refundedMinor = detail.refundSummary?.refundedMinor ?? 0;
  const canRefund = payment.status === "succeeded" && refundableMinor > 0;
  const canCancel = !["succeeded", "cancelled", "unknown", "failed"].includes(
    payment.status,
  );
  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-2">
          <Link
            href="/payments"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" />
            <span>{t.nav.payments}</span>
          </Link>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h1 className="font-mono text-xl font-semibold">{payment.id}</h1>
            <span
              className={`text-sm font-medium ${statusTextClass(payment.status)}`}
            >
              {statusLabel(payment.status)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">
            {payment.description ?? "—"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={
              ["pending", "created", "submitted"].includes(payment.status)
                ? "default"
                : "outline"
            }
            size="sm"
            onClick={() => setQrOpen(true)}
          >
            <QrCode className="h-4 w-4" />
            <span>{t.qr.button}</span>
          </Button>
          {payment.status === "succeeded" ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleCopyReceipt()}
            >
              <Copy className="h-4 w-4" />
              <span>{t.checkout.copyReceipt}</span>
            </Button>
          ) : null}
          {canRefund ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setRefundAmount(String(refundableMinor));
                setRefundOpen(true);
              }}
            >
              <RotateCcw className="h-4 w-4" />
              <span>{t.actions.issueRefund}</span>
            </Button>
          ) : null}
          {payment.status === "failed" ? (
            <Button size="sm" onClick={() => setRetryOpen(true)}>
              <RotateCcw className="h-4 w-4" />
              <span>{t.actions.retryPayment}</span>
            </Button>
          ) : null}
          {canCancel ? (
            <Button
              variant="outline"
              size="sm"
              disabled={cancelling}
              onClick={() => void handleCancel()}
            >
              {t.actions.cancelPayment}
            </Button>
          ) : null}
        </div>
      </div>

      {payment.status === "unknown" ? (
        <p className="rounded-[4px] border border-[#f7b955]/45 bg-[#fff8eb] px-4 py-3 text-sm text-[#6b4400] dark:border-[#f7b955]/30 dark:bg-[#3a2a12] dark:text-[#f7d288]">
          {t.payments.unknownNote}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {locale === "ar" ? "المبلغ" : "Amount"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-lg font-semibold tabular-nums">
              {formatMinorAmount(payment.amountMinor, payment.currency, locale)}
            </p>
            {refundedMinor > 0 ? (
              <p className="mt-1 font-mono text-[11px] text-[#c50f1f] dark:text-[#f1707b] tabular-nums">
                -{formatMinorAmount(refundedMinor, payment.currency, locale)}{" "}
                {locale === "ar" ? "مسترد" : "refunded"}
              </p>
            ) : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {locale === "ar" ? "التاجر" : "Merchant"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm font-medium">
              {detail.merchant?.name ?? payment.merchantId}
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {locale === "ar" ? "نمط التفاعل" : "Interaction mode"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-sm">{payment.interactionMode}</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-1">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              {locale === "ar" ? "مفتاح عدم التكرار" : "Idempotency key"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="font-mono text-xs truncate">
              {payment.idempotencyKey}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.payments.attemptsTitle}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {locale === "ar" ? "المحاولة" : "Attempt"}
                </TableHead>
                <TableHead>{locale === "ar" ? "المزود" : "Provider"}</TableHead>
                <TableHead>
                  {locale === "ar" ? "المرجع" : "Reference"}
                </TableHead>
                <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                <TableHead>{locale === "ar" ? "ملاحظة" : "Details"}</TableHead>
                <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {detail.attempts.map((a) => (
                <TableRow key={a.id}>
                  <TableCell className="font-mono text-xs">
                    #{a.attemptNumber} · {a.id}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {a.providerCode}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {a.providerReference ?? "—"}
                  </TableCell>
                  <TableCell
                    className={`text-sm font-medium ${statusTextClass(a.status)}`}
                  >
                    {statusLabel(a.status)}
                  </TableCell>
                  <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                    {a.failureCode
                      ? `${a.failureCode}: ${a.failureMessage ?? ""}`
                      : "—"}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(a.createdAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {detail.refunds && detail.refunds.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{t.refunds.historyTitle}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {locale === "ar" ? "الاسترداد" : "Refund"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "المرجع" : "Reference"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>{locale === "ar" ? "السبب" : "Reason"}</TableHead>
                  <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.refunds.map((rf) => (
                  <TableRow key={rf.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      {rf.id}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {rf.providerRefundRef ?? "—"}
                    </TableCell>
                    <TableCell className="font-mono font-medium tabular-nums">
                      {formatMinorAmount(rf.amountMinor, rf.currency, locale)}
                    </TableCell>
                    <TableCell
                      className={`text-sm font-medium ${statusTextClass(rf.status)}`}
                    >
                      {statusLabel(rf.status)}
                    </TableCell>
                    <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                      {rf.reason}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(rf.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      {detail.disputes && detail.disputes.length > 0 ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between gap-2">
            <CardTitle>{t.disputes.historyTitle}</CardTitle>
            <Link
              href="/disputes"
              className="text-xs font-medium text-primary hover:underline"
            >
              {locale === "ar" ? "إدارة النزاعات" : "Manage disputes"}
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>
                    {locale === "ar" ? "النزاع" : "Dispute"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "السبب" : "Reason code"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>
                    {locale === "ar" ? "الأدلة" : "Evidence"}
                  </TableHead>
                  <TableHead>
                    {locale === "ar" ? "الموعد النهائي" : "Due"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {detail.disputes.map((dsp) => (
                  <TableRow key={dsp.id}>
                    <TableCell className="font-mono text-xs font-medium">
                      {dsp.id}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {dsp.reasonCode}
                    </TableCell>
                    <TableCell className="font-mono font-medium tabular-nums">
                      {formatMinorAmount(dsp.amountMinor, dsp.currency, locale)}
                    </TableCell>
                    <TableCell
                      className={`text-sm font-medium ${statusTextClass(dsp.status)}`}
                    >
                      {statusLabel(dsp.status)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {dsp.evidence?.length ?? 0} {t.disputes.evidenceCount}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {dsp.dueBy ? formatDateTime(dsp.dueBy, locale) : "—"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>{t.payments.journalTitle}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {detail.journalEntries.length ? (
            detail.journalEntries.map((entry) => (
              <div key={entry.id} className="space-y-2">
                <p className="font-mono text-xs text-muted-foreground">
                  {entry.id} · {entry.memo}
                </p>
                <div className="rounded-lg border border-border overflow-hidden">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>
                          {locale === "ar" ? "الحساب" : "Account"}
                        </TableHead>
                        <TableHead>
                          {locale === "ar" ? "الاتجاه" : "Side"}
                        </TableHead>
                        <TableHead className="text-end">
                          {locale === "ar" ? "المبلغ" : "Amount"}
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {entry.lines.map((line) => (
                        <TableRow key={line.id}>
                          <TableCell className="text-xs">
                            <span className="font-mono">
                              {line.accountCode}
                            </span>{" "}
                            · {line.accountLabel}
                          </TableCell>
                          <TableCell className="font-mono text-xs uppercase">
                            {line.direction}
                          </TableCell>
                          <TableCell className="text-end font-mono tabular-nums">
                            {formatMinorAmount(
                              line.amountMinor,
                              line.currency,
                              locale,
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">
              {t.payments.noJournal}
            </p>
          )}
        </CardContent>
      </Card>

      <Dialog open={retryOpen} onOpenChange={setRetryOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.actions.retryPayment}</DialogTitle>
            <DialogDescription>
              {locale === "ar"
                ? `ستُنفَّذ المحاولة الجديدة عبر نفس المزود (${payment.requestedProviderCode ?? ""}). التحويل التلقائي لمزود بديل معطّل.`
                : `New attempt stays locked to requested provider (${payment.requestedProviderCode ?? ""}). Silent fallback is disabled.`}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRetry} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="retry-outcome">{t.payments.outcomeLabel}</Label>
              <select
                id="retry-outcome"
                value={retryOutcome}
                onChange={(e) => setRetryOutcome(e.target.value)}
                className="flex h-10 w-full rounded-lg border border-input bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="succeeded">{t.status.succeeded}</option>
                <option value="pending">{t.status.pending}</option>
                <option value="unknown">{t.status.unknown}</option>
                <option value="failed">{t.status.failed}</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRetryOpen(false)}
              >
                {t.actions.close}
              </Button>
              <Button type="submit" disabled={retrying}>
                {t.actions.retryPayment}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={refundOpen} onOpenChange={setRefundOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.refunds.dialogTitle}</DialogTitle>
            <DialogDescription>{t.refunds.dialogDesc}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleRefund} className="space-y-4">
            <div className="rounded-[4px] border border-border bg-secondary/45 px-3 py-2 text-xs flex items-center justify-between gap-2">
              <span className="text-muted-foreground">
                {t.refunds.remainingLabel}
              </span>
              <span className="font-mono font-semibold tabular-nums">
                {formatMinorAmount(refundableMinor, payment.currency, locale)}
              </span>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="refund-amount">{t.refunds.amountLabel}</Label>
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 min-h-[28px] px-2 text-[11px]"
                    onClick={() =>
                      setRefundAmount(
                        String(Math.max(1, Math.floor(refundableMinor / 2))),
                      )
                    }
                  >
                    {t.refunds.halfRefund}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 min-h-[28px] px-2 text-[11px]"
                    onClick={() => setRefundAmount(String(refundableMinor))}
                  >
                    {t.refunds.fullRefund}
                  </Button>
                </div>
              </div>
              <Input
                id="refund-amount"
                type="number"
                required
                min={1}
                max={refundableMinor}
                step={1}
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                className="font-mono"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refund-reason">{t.refunds.reasonLabel}</Label>
              <Textarea
                id="refund-reason"
                required
                minLength={5}
                maxLength={240}
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder={t.refunds.reasonPlaceholder}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="refund-outcome">{t.payments.outcomeLabel}</Label>
              <select
                id="refund-outcome"
                value={refundOutcome}
                onChange={(e) => setRefundOutcome(e.target.value)}
                className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
              >
                <option value="succeeded">{t.status.succeeded}</option>
                <option value="unknown">{t.status.unknown}</option>
                <option value="failed">{t.status.failed}</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setRefundOpen(false)}
              >
                {t.actions.close}
              </Button>
              <Button
                type="submit"
                disabled={refunding || refundReason.trim().length < 5}
              >
                {t.actions.issueRefund}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <PaymentQrDialog
        intentId={payment.id}
        open={qrOpen}
        onOpenChange={setQrOpen}
        onPaid={() => void load()}
      />
    </div>
  );
}
