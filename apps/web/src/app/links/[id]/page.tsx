"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import QRCode from "qrcode";
import { ArrowLeft, Copy, ExternalLink, Save, Trash2 } from "lucide-react";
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

interface PaymentLinkDetailData {
  link: {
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
  };
  payments: Array<{
    id: string;
    amountMinor: number;
    currency: string;
    status: string;
    customerRef: string | null;
    createdAt: string;
  }>;
}

export default function PaymentLinkDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { merchantId, locale, t } = useApp();
  const [data, setData] = React.useState<PaymentLinkDetailData | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [qrDataUrl, setQrDataUrl] = React.useState<string | null>(null);

  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [amountMinor, setAmountMinor] = React.useState("");
  const [maxUses, setMaxUses] = React.useState("");
  const [status, setStatus] = React.useState<"active" | "paused">("active");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/payment-links/${params.id}?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const json = (await res.json()) as PaymentLinkDetailData;
        setData(json);
        setTitle(json.link.title);
        setDescription(json.link.description ?? "");
        setAmountMinor(String(json.link.amountMinor));
        setMaxUses(json.link.maxUses !== null ? String(json.link.maxUses) : "");
        setStatus(json.link.status === "paused" ? "paused" : "active");
      } else {
        setData(null);
      }
    } finally {
      setLoading(false);
    }
  }, [params.id, merchantId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  React.useEffect(() => {
    if (!data?.link.code) {
      setQrDataUrl(null);
      return;
    }
    const origin =
      typeof window !== "undefined"
        ? window.location.origin
        : "http://localhost:3000";
    const url = buildPaymentLinkCheckoutUrl(origin, data.link.code);
    QRCode.toDataURL(url, { width: 220, margin: 2 })
      .then((uri) => setQrDataUrl(uri))
      .catch(() => setQrDataUrl(null));
  }, [data?.link.code]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setSaving(true);
    try {
      const parsedAmount = Number.parseInt(amountMinor, 10);
      const res = await fetch(`/api/v1/dev/payment-links/${data.link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          title,
          description: description.trim() || null,
          amountMinor: parsedAmount,
          maxUses: maxUses.trim() ? Number.parseInt(maxUses, 10) : null,
          status,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json.message === "string" ? json.message : "Update failed",
        );
      }
      toast.success(
        locale === "ar" ? "تم تحديث رابط الدفع" : "Payment link updated",
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!data) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/v1/dev/payment-links/${data.link.id}?merchantId=${encodeURIComponent(merchantId)}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json.message === "string" ? json.message : "Delete failed",
        );
      }
      toast.success(
        locale === "ar" ? "تم حذف رابط الدفع" : "Payment link deleted",
      );
      setDeleteOpen(false);
      router.push("/links");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    } finally {
      setDeleting(false);
    }
  };

  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  if (loading) {
    return (
      <div className="h-48 animate-pulse rounded-[8px] border border-border bg-card" />
    );
  }

  if (!data) {
    return (
      <div className="space-y-4">
        <Button variant="outline" size="sm" asChild>
          <Link href="/links">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.actions.back}</span>
          </Link>
        </Button>
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            {t.links.unavailableTitle}
          </CardContent>
        </Card>
      </div>
    );
  }

  const { link, payments } = data;
  const checkoutUrl =
    typeof window !== "undefined"
      ? buildPaymentLinkCheckoutUrl(window.location.origin, link.code)
      : `/pay/link/${link.code}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/links" className="hover:text-foreground">
              {t.links.heading}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-mono text-foreground">{link.code}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {link.title}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono">{link.id}</span>
            <span aria-hidden="true">·</span>
            <span>{link.providerDisplayName}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${statusTextClass(link.effectiveStatus)}`}
            >
              {statusLabel(link.effectiveStatus)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/links">
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
              <span>{t.actions.back}</span>
            </Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              await navigator.clipboard.writeText(checkoutUrl);
              toast.success(
                locale === "ar" ? "تم نسخ الرابط" : "Payment link copied",
              );
            }}
          >
            <Copy className="h-4 w-4" />
            <span>{t.links.copyUrl}</span>
          </Button>
          <Button size="sm" asChild>
            <a href={`/pay/link/${encodeURIComponent(link.code)}`}>
              <ExternalLink className="h-4 w-4" />
              <span>{t.links.openLink}</span>
            </a>
          </Button>
          <Button
            variant="destructive"
            size="sm"
            disabled={link.usedCount > 0}
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="h-4 w-4" />
            <span>{t.actions.deleteAction}</span>
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">
            {locale === "ar" ? "المبلغ" : "Amount"}
          </p>
          <p className="mt-1 font-display font-mono text-xl font-semibold tabular-nums">
            {formatMinorAmount(link.amountMinor, link.currency, locale)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">{t.links.usesLabel}</p>
          <p className="mt-1 font-display font-mono text-xl font-semibold tabular-nums">
            {formatUsageQuota(link.usedCount, link.maxUses, t.links.unlimited)}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">
            {t.links.collectedLabel}
          </p>
          <p className="mt-1 font-display font-mono text-xl font-semibold tabular-nums">
            {formatMinorAmount(link.collectedMinor, link.currency, locale)}
          </p>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>{t.links.editTitle}</CardTitle>
            <CardDescription>{t.links.createDesc}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="edit-link-title">{t.links.titleLabel}</Label>
                <Input
                  id="edit-link-title"
                  required
                  minLength={3}
                  maxLength={80}
                  disabled={link.status === "suspended"}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="edit-link-amount">
                    {t.payments.amountLabel}
                  </Label>
                  <Input
                    id="edit-link-amount"
                    inputMode="numeric"
                    required
                    disabled={link.status === "suspended"}
                    value={amountMinor}
                    onChange={(e) => setAmountMinor(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-link-max">{t.links.maxUsesLabel}</Label>
                  <Input
                    id="edit-link-max"
                    type="number"
                    min={Math.max(1, link.usedCount)}
                    max={10000}
                    disabled={link.status === "suspended"}
                    value={maxUses}
                    onChange={(e) => setMaxUses(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="edit-link-status">
                    {locale === "ar" ? "الحالة" : "Status"}
                  </Label>
                  <select
                    id="edit-link-status"
                    disabled={link.status === "suspended"}
                    value={status}
                    onChange={(e) =>
                      setStatus(e.target.value as "active" | "paused")
                    }
                    className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                  >
                    <option value="active">{t.status.active}</option>
                    <option value="paused">{t.status.paused}</option>
                  </select>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="edit-link-desc">{t.links.descLabel}</Label>
                <Input
                  id="edit-link-desc"
                  maxLength={240}
                  disabled={link.status === "suspended"}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>

              {link.status === "suspended" ? (
                <p className="text-xs text-[#c50f1f] dark:text-[#f1707b]">
                  {link.blockedReason}
                </p>
              ) : null}

              <div className="flex justify-end">
                <Button
                  type="submit"
                  disabled={
                    saving ||
                    link.status === "suspended" ||
                    title.trim().length < 3
                  }
                >
                  <Save className="h-4 w-4" />
                  <span>{t.actions.saveChanges}</span>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t.links.qrTitle}</CardTitle>
            <CardDescription>{t.links.qrSubtitle}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-3">
            {qrDataUrl ? (
              <div className="rounded-[6px] border border-border bg-white p-3">
                <img
                  src={qrDataUrl}
                  alt={`QR code for ${link.title}`}
                  width={200}
                  height={200}
                  className="h-48 w-48"
                />
              </div>
            ) : null}
            <p className="break-all text-center font-mono text-xs text-muted-foreground">
              /pay/link/{link.code}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.links.recentRedemptions}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{locale === "ar" ? "الطلب" : "Intent"}</TableHead>
                <TableHead>{locale === "ar" ? "العميل" : "Customer"}</TableHead>
                <TableHead>{locale === "ar" ? "المبلغ" : "Amount"}</TableHead>
                <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
                <TableHead className="text-end" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {payments.map((pi) => (
                <TableRow key={pi.id}>
                  <TableCell className="font-mono text-xs font-medium">
                    {pi.id}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {pi.customerRef ?? "—"}
                  </TableCell>
                  <TableCell className="font-mono font-medium tabular-nums">
                    {formatMinorAmount(pi.amountMinor, pi.currency, locale)}
                  </TableCell>
                  <TableCell
                    className={`text-xs font-semibold ${statusTextClass(pi.status)}`}
                  >
                    {statusLabel(pi.status)}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(pi.createdAt, locale)}
                  </TableCell>
                  <TableCell className="text-end">
                    <Link
                      href={`/payments/${pi.id}`}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      {t.actions.viewDetails}
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
              {!payments.length ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {t.links.noRedemptions}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.links.deleteTitle}</DialogTitle>
            <DialogDescription>{t.links.deleteDesc}</DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => setDeleteOpen(false)}
            >
              {t.actions.cancelAction}
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => void handleDelete()}
            >
              {t.actions.confirmDelete}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
