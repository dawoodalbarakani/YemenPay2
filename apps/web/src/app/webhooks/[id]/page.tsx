"use client";

import * as React from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  RotateCcw,
  Save,
  Send,
  Trash2,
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
import { formatDateTime, statusTextClass } from "@/lib/utils";

const EVENT_OPTIONS = [
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "payment.dispute_opened",
  "payment.dispute_resolved",
  "payment.expired",
] as const;

interface WebhookDetailResponse {
  endpoint: {
    id: string;
    merchantId: string;
    url: string;
    eventTypes: string[];
    secretHint: string;
    status: string;
    createdAt: string;
  };
  deliveries: Array<{
    id: string;
    endpointId: string;
    eventType: string;
    status: string;
    responseCode: number | null;
    attempts: number;
    createdAt: string;
  }>;
}

export default function WebhookDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { merchantId, locale, t } = useApp();
  const [data, setData] = React.useState<WebhookDetailResponse | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [testing, setTesting] = React.useState(false);
  const [deleting, setDeleting] = React.useState(false);
  const [deleteOpen, setDeleteOpen] = React.useState(false);
  const [rotatedSecret, setRotatedSecret] = React.useState<string | null>(null);

  const [url, setUrl] = React.useState("");
  const [events, setEvents] = React.useState<string[]>([]);
  const [status, setStatus] = React.useState<"active" | "disabled">("active");

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/webhooks/${params.id}?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const json = (await res.json()) as WebhookDetailResponse;
        setData(json);
        setUrl(json.endpoint.url);
        setEvents(json.endpoint.eventTypes);
        setStatus(json.endpoint.status === "disabled" ? "disabled" : "active");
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

  const toggleEvent = (eventType: string) => {
    setEvents((prev) =>
      prev.includes(eventType)
        ? prev.filter((item) => item !== eventType)
        : [...prev, eventType],
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/v1/dev/webhooks/${data.endpoint.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          url,
          eventTypes: events,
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
        locale === "ar"
          ? "تم تحديث نقطة الويب هوك"
          : "Webhook endpoint updated",
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (simulateFailure: boolean) => {
    if (!data) return;
    setTesting(true);
    try {
      const res = await fetch(`/api/v1/dev/webhooks/${data.endpoint.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType: events[0] ?? "payment.succeeded",
          simulateFailure,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json.message === "string"
            ? json.message
            : "Test dispatch failed",
        );
      }
      toast.success(
        simulateFailure
          ? "Simulated 502 dead-letter event recorded"
          : `Test delivery recorded (HTTP ${json.delivery?.responseCode ?? 200})`,
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test dispatch failed");
    } finally {
      setTesting(false);
    }
  };

  const handleRotateSecret = async () => {
    if (!data) return;
    setTesting(true);
    try {
      const res = await fetch(
        `/api/v1/dev/webhooks/${data.endpoint.id}/rotate-secret`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ merchantId }),
        },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json.message === "string"
            ? json.message
            : "Secret rotation failed",
        );
      }
      setRotatedSecret(json.signingSecret ?? null);
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Secret rotation failed",
      );
    } finally {
      setTesting(false);
    }
  };

  const handleDelete = async () => {
    if (!data) return;
    setDeleting(true);
    try {
      const res = await fetch(
        `/api/v1/dev/webhooks/${data.endpoint.id}?merchantId=${encodeURIComponent(merchantId)}`,
        { method: "DELETE" },
      );
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof json.message === "string" ? json.message : "Delete failed",
        );
      }
      toast.success(
        locale === "ar" ? "تم حذف نقطة الويب هوك" : "Webhook endpoint deleted",
      );
      setDeleteOpen(false);
      router.push("/webhooks");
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
          <Link href="/webhooks">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.actions.back}</span>
          </Link>
        </Button>
        <Card>
          <CardContent className="py-10 text-center text-sm text-muted-foreground">
            —
          </CardContent>
        </Card>
      </div>
    );
  }

  const { endpoint, deliveries } = data;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/webhooks" className="hover:text-foreground">
              {t.webhooks.heading}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-mono text-foreground">{endpoint.id}</span>
          </div>
          <h1 className="break-all font-display text-2xl font-semibold tracking-tight">
            {endpoint.url}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="font-mono">{endpoint.secretHint}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${statusTextClass(endpoint.status)}`}
            >
              {statusLabel(endpoint.status)}
            </span>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/webhooks">
              <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
              <span>{t.actions.back}</span>
            </Link>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={testing || endpoint.status !== "active"}
            onClick={() => void handleTest(false)}
          >
            <Send className="h-4 w-4" />
            <span>{t.actions.sendTest}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={testing || endpoint.status !== "active"}
            onClick={() => void handleTest(true)}
          >
            <AlertTriangle className="h-4 w-4" />
            <span>{t.webhooks.simulateDeadLetter}</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={testing}
            onClick={() => void handleRotateSecret()}
          >
            <RotateCcw className="h-4 w-4" />
            <span>{t.webhooks.rotateSecret}</span>
          </Button>
          <Button
            variant="destructive"
            size="sm"
            onClick={() => setDeleteOpen(true)}
          >
            <Trash2 className="h-4 w-4" />
            <span>{t.actions.deleteAction}</span>
          </Button>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.webhooks.editTitle}</CardTitle>
          <CardDescription>{t.webhooks.subheading}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSave} className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="edit-wh-url">{t.webhooks.urlLabel}</Label>
                <Input
                  id="edit-wh-url"
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="edit-wh-status">
                  {locale === "ar" ? "الحالة" : "Status"}
                </Label>
                <select
                  id="edit-wh-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as "active" | "disabled")
                  }
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="active">{t.status.active}</option>
                  <option value="disabled">{t.status.disabled}</option>
                </select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>{t.webhooks.eventsLabel}</Label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {EVENT_OPTIONS.map((ev) => (
                  <label
                    key={ev}
                    className="flex cursor-pointer items-center gap-2.5 rounded-[4px] border border-border bg-secondary/35 px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={events.includes(ev)}
                      onChange={() => toggleEvent(ev)}
                      className="h-4 w-4 accent-[#0f6cbd]"
                    />
                    <span className="font-mono text-xs">{ev}</span>
                  </label>
                ))}
              </div>
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={saving || events.length === 0}>
                <Save className="h-4 w-4" />
                <span>{t.actions.saveChanges}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.webhooks.deliveriesTitle}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{locale === "ar" ? "المعرف" : "Delivery"}</TableHead>
                <TableHead>{locale === "ar" ? "الحدث" : "Event"}</TableHead>
                <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                <TableHead>HTTP</TableHead>
                <TableHead>
                  {locale === "ar" ? "المحاولات" : "Attempts"}
                </TableHead>
                <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {deliveries.map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="font-mono text-xs">{d.id}</TableCell>
                  <TableCell className="font-mono text-xs">
                    {d.eventType}
                  </TableCell>
                  <TableCell
                    className={`text-sm font-medium ${statusTextClass(d.status)}`}
                  >
                    {statusLabel(d.status)}
                  </TableCell>
                  <TableCell className="font-mono text-xs tabular-nums">
                    {d.responseCode ?? "—"}
                  </TableCell>
                  <TableCell className="font-mono tabular-nums">
                    {d.attempts}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(d.createdAt, locale)}
                  </TableCell>
                </TableRow>
              ))}
              {!deliveries.length ? (
                <TableRow>
                  <TableCell
                    colSpan={6}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    —
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={Boolean(rotatedSecret)}
        onOpenChange={(open) => {
          if (!open) setRotatedSecret(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.webhooks.secretTitle}</DialogTitle>
            <DialogDescription>{t.webhooks.secretDesc}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={rotatedSecret ?? ""}
              className="font-mono text-xs"
            />
            <Button
              type="button"
              variant="outline"
              onClick={async () => {
                if (!rotatedSecret) return;
                await navigator.clipboard.writeText(rotatedSecret);
                toast.success(
                  locale === "ar" ? "تم النسخ" : "Signing secret copied",
                );
              }}
            >
              <Copy className="h-4 w-4" />
              <span>{t.actions.copy}</span>
            </Button>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => setRotatedSecret(null)}>
              {t.actions.close}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.webhooks.deleteTitle}</DialogTitle>
            <DialogDescription>{t.webhooks.deleteDesc}</DialogDescription>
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
