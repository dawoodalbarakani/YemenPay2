"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Settings2,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers";
import { ListGridToggle } from "@/components/view-toggle";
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
import {
  filterItemsByQuery,
  normalizeViewMode,
  type ViewMode,
} from "@/lib/view-mode";
import {
  buildSampleWebhookPayload,
  buildWebhookSigningInput,
  isValidSignatureHeaderFormat,
} from "@/lib/webhook-signature";

interface WebhookEndpointRow {
  id: string;
  url: string;
  eventTypes: string[];
  secretHint: string;
  status: string;
  createdAt: string;
}

interface WebhookDeliveryRow {
  id: string;
  endpointId: string;
  eventType: string;
  status: string;
  responseCode: number | null;
  attempts: number;
  createdAt: string;
}

const EVENT_OPTIONS = [
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "payment.dispute_opened",
  "payment.dispute_resolved",
  "payment.expired",
] as const;

function WebhooksContent() {
  const { merchantId, locale, t } = useApp();
  const searchParams = useSearchParams();
  const [endpoints, setEndpoints] = React.useState<WebhookEndpointRow[]>([]);
  const [deliveries, setDeliveries] = React.useState<WebhookDeliveryRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [search, setSearch] = React.useState("");
  const [viewMode, setViewMode] = React.useState<ViewMode>(() =>
    normalizeViewMode(searchParams.get("view")),
  );
  const [createOpen, setCreateOpen] = React.useState(false);
  const [url, setUrl] = React.useState("");
  const [events, setEvents] = React.useState<string[]>([
    "payment.succeeded",
    "payment.failed",
  ]);
  const [saving, setSaving] = React.useState(false);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [createdSecret, setCreatedSecret] = React.useState<string | null>(null);

  const [labEventType, setLabEventType] = React.useState<string>(
    EVENT_OPTIONS[0],
  );
  const [labSecret, setLabSecret] = React.useState(
    "whsec_sbx_demo_verify_only_key",
  );
  const [labTimestamp, setLabTimestamp] = React.useState<number | null>(null);
  const [labPayload, setLabPayload] = React.useState<string>("");
  const [labSignature, setLabSignature] = React.useState<string>("");
  const [labSigning, setLabSigning] = React.useState(false);

  const filteredEndpoints = React.useMemo(
    () =>
      filterItemsByQuery(endpoints, search, "all", (ep) => [
        ep.id,
        ep.url,
        ep.status,
        ...ep.eventTypes,
      ]),
    [endpoints, search],
  );

  const computeLabSignature = React.useCallback(
    async (eventTypeArg: string, secretArg: string) => {
      const ts = Math.floor(Date.now() / 1000);
      const payload = buildSampleWebhookPayload({
        eventType: eventTypeArg,
        merchantId,
      });
      setLabTimestamp(ts);
      setLabPayload(payload);
      if (typeof window === "undefined" || !window.crypto?.subtle) {
        setLabSignature("");
        return;
      }
      setLabSigning(true);
      try {
        const enc = new TextEncoder();
        const key = await window.crypto.subtle.importKey(
          "raw",
          enc.encode(secretArg || "whsec_sbx_demo_verify_only_key"),
          { name: "HMAC", hash: "SHA-256" },
          false,
          ["sign"],
        );
        const signingInput = buildWebhookSigningInput(ts, payload);
        const sigBuf = await window.crypto.subtle.sign(
          "HMAC",
          key,
          enc.encode(signingInput),
        );
        const hex = Array.from(new Uint8Array(sigBuf))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        setLabSignature(`sha256=${hex}`);
      } finally {
        setLabSigning(false);
      }
    },
    [merchantId],
  );

  React.useEffect(() => {
    void computeLabSignature(labEventType, labSecret);
  }, [computeLabSignature, labEventType, labSecret]);

  const load = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/webhooks?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const data = await res.json();
        setEndpoints(data.endpoints ?? []);
        setDeliveries(data.deliveries ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [merchantId]);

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

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/v1/dev/webhooks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantId, url, eventTypes: events }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Failed to register webhook endpoint",
        );
      }
      setCreateOpen(false);
      setUrl("");
      setCreatedSecret(data.signingSecret ?? null);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to register");
    } finally {
      setSaving(false);
    }
  };

  const copySecret = async () => {
    if (!createdSecret) return;
    await navigator.clipboard.writeText(createdSecret);
    toast.success(locale === "ar" ? "تم النسخ" : "Signing secret copied");
  };

  const toggleStatus = async (ep: WebhookEndpointRow) => {
    const next = ep.status === "active" ? "disabled" : "active";
    setBusyId(ep.id);
    try {
      const res = await fetch(`/api/v1/dev/webhooks/${ep.id}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) throw new Error("Failed to update endpoint status");
      toast.success(`${ep.id} → ${next}`);
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  };

  const sendTest = async (ep: WebhookEndpointRow, simulateFailure = false) => {
    setBusyId(ep.id);
    try {
      const res = await fetch(`/api/v1/dev/webhooks/${ep.id}/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventType: ep.eventTypes[0] ?? "payment.succeeded",
          simulateFailure,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Test dispatch failed",
        );
      }
      toast.success(
        simulateFailure
          ? "Simulated dead-letter event queued (inspect in Super Admin Outbox)"
          : `Test delivery recorded (HTTP ${data.delivery?.responseCode ?? 200})`,
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test dispatch failed");
    } finally {
      setBusyId(null);
    }
  };

  const rotateSecret = async (ep: WebhookEndpointRow) => {
    setBusyId(ep.id);
    try {
      const res = await fetch(`/api/v1/dev/webhooks/${ep.id}/rotate-secret`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Secret rotation failed",
        );
      }
      setCreatedSecret(data.signingSecret ?? null);
      await load();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Secret rotation failed",
      );
    } finally {
      setBusyId(null);
    }
  };

  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.webhooks.heading}
          </h1>
          <p className="text-sm text-muted-foreground max-w-2xl">
            {t.webhooks.subheading}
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
            <Link href="/webhooks/new">
              <Plus className="h-4 w-4" />
              <span>{t.actions.registerWebhook}</span>
            </Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t.webhooks.searchPlaceholder}
            className="ps-9"
          />
        </div>
        <ListGridToggle
          value={viewMode}
          onChange={setViewMode}
          listLabel={t.actions.listView}
          gridLabel={t.actions.gridView}
        />
      </div>

      {viewMode === "grid" ? (
        filteredEndpoints.length ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {filteredEndpoints.map((ep) => (
              <Card
                key={ep.id}
                className="flex flex-col justify-between transition-shadow hover:shadow-[var(--fluent-shadow-4)]"
              >
                <div className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-mono text-xs text-muted-foreground">
                        {ep.id} · {ep.secretHint}
                      </p>
                      <p className="mt-1 break-all font-mono text-sm font-semibold text-foreground">
                        {ep.url}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-xs font-semibold ${statusTextClass(ep.status)}`}
                    >
                      {statusLabel(ep.status)}
                    </span>
                  </div>

                  <p className="font-mono text-xs text-muted-foreground">
                    {ep.eventTypes.join(" · ")}
                  </p>

                  <p className="font-mono text-[11px] text-muted-foreground tabular-nums">
                    {formatDateTime(ep.createdAt, locale)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busyId === ep.id || ep.status !== "active"}
                    onClick={() => void sendTest(ep, false)}
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>{t.actions.sendTest}</span>
                  </Button>
                  <Button variant="outline" size="sm" asChild>
                    <Link href={`/webhooks/${ep.id}`}>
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
              {loading ? "..." : "—"}
            </CardContent>
          </Card>
        )
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>{t.webhooks.endpointsTitle}</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{locale === "ar" ? "الرابط" : "URL"}</TableHead>
                  <TableHead>
                    {locale === "ar" ? "الأحداث" : "Events"}
                  </TableHead>
                  <TableHead>{locale === "ar" ? "السر" : "Secret"}</TableHead>
                  <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                  <TableHead>{locale === "ar" ? "الوقت" : "Created"}</TableHead>
                  <TableHead className="text-end">
                    {locale === "ar" ? "إجراءات" : "Actions"}
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredEndpoints.map((ep) => (
                  <TableRow key={ep.id}>
                    <TableCell className="font-mono text-xs">
                      {ep.url}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {ep.eventTypes.join(" · ")}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {ep.secretHint}
                    </TableCell>
                    <TableCell
                      className={`text-sm font-medium ${statusTextClass(ep.status)}`}
                    >
                      {statusLabel(ep.status)}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(ep.createdAt, locale)}
                    </TableCell>
                    <TableCell className="text-end">
                      <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busyId === ep.id || ep.status !== "active"}
                          onClick={() => void sendTest(ep, false)}
                        >
                          <Send className="h-3.5 w-3.5" />
                          <span>{t.actions.sendTest}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId === ep.id || ep.status !== "active"}
                          onClick={() => void sendTest(ep, true)}
                        >
                          <AlertTriangle className="h-3.5 w-3.5" />
                          <span>{t.webhooks.simulateDeadLetter}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId === ep.id}
                          onClick={() => void rotateSecret(ep)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          <span>{t.webhooks.rotateSecret}</span>
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          disabled={busyId === ep.id}
                          onClick={() => void toggleStatus(ep)}
                        >
                          {ep.status === "active"
                            ? t.actions.disable
                            : t.actions.enable}
                        </Button>
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/webhooks/${ep.id}`}>
                            {t.actions.manage}
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
                {!filteredEndpoints.length ? (
                  <TableRow>
                    <TableCell
                      colSpan={6}
                      className="py-8 text-center text-sm text-muted-foreground"
                    >
                      {loading ? "..." : "—"}
                    </TableCell>
                  </TableRow>
                ) : null}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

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
                    {loading ? "..." : "—"}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-primary" />
            <span>{t.webhooks.labTitle}</span>
          </CardTitle>
          <CardDescription>{t.webhooks.labDesc}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="lab-event">{t.webhooks.eventTypeLabel}</Label>
              <select
                id="lab-event"
                value={labEventType}
                onChange={(e) => setLabEventType(e.target.value)}
                className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm font-mono text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
              >
                {EVENT_OPTIONS.map((ev) => (
                  <option key={ev} value={ev}>
                    {ev}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="lab-secret">{t.webhooks.sampleSecretLabel}</Label>
              <div className="flex gap-2">
                <Input
                  id="lab-secret"
                  value={labSecret}
                  onChange={(e) => setLabSecret(e.target.value)}
                  className="font-mono text-xs flex-1"
                />
                <Button
                  type="button"
                  variant="outline"
                  disabled={labSigning}
                  onClick={() =>
                    void computeLabSignature(labEventType, labSecret)
                  }
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>{t.webhooks.signAction}</span>
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>{t.webhooks.verifyInputHeader}</Label>
              <div className="flex items-center gap-3">
                {isValidSignatureHeaderFormat(labSignature) ? (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-[#107c10] dark:text-[#54b054]">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{t.webhooks.signatureValid}</span>
                  </span>
                ) : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!labTimestamp || !labSignature}
                  onClick={async () => {
                    await navigator.clipboard.writeText(
                      `X-YemenPay-Timestamp: ${labTimestamp ?? ""}\nX-YemenPay-Signature: ${labSignature}`,
                    );
                    toast.success(
                      locale === "ar" ? "تم نسخ الترويسات" : "Headers copied",
                    );
                  }}
                >
                  <Copy className="h-3.5 w-3.5" />
                  <span>{t.actions.copy}</span>
                </Button>
              </div>
            </div>
            <pre className="overflow-x-auto rounded-[4px] border border-border bg-secondary/40 p-3 font-mono text-xs text-foreground">
              {`X-YemenPay-Timestamp: ${labTimestamp ?? "—"}
X-YemenPay-Signature: ${labSignature || "—"}`}
            </pre>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label>{t.webhooks.samplePayloadLabel}</Label>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(labPayload);
                  toast.success(
                    locale === "ar" ? "تم نسخ الحمولة" : "Payload copied",
                  );
                }}
              >
                <Copy className="h-3.5 w-3.5" />
                <span>{t.actions.copy}</span>
              </Button>
            </div>
            <pre className="max-h-60 overflow-auto rounded-[4px] border border-border bg-secondary/40 p-3 font-mono text-xs text-foreground">
              {labPayload}
            </pre>
          </div>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.actions.registerWebhook}</DialogTitle>
            <DialogDescription>{t.webhooks.subheading}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="wh-url">{t.webhooks.urlLabel}</Label>
              <Input
                id="wh-url"
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://hooks.merchant.example/yemenpay"
              />
            </div>
            <div className="space-y-2">
              <Label>{t.webhooks.eventsLabel}</Label>
              <div className="space-y-2">
                {EVENT_OPTIONS.map((ev) => (
                  <label
                    key={ev}
                    className="flex items-center gap-2.5 text-sm cursor-pointer"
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
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                {t.actions.close}
              </Button>
              <Button type="submit" disabled={saving || events.length === 0}>
                {t.actions.registerWebhook}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(createdSecret)}
        onOpenChange={(open) => {
          if (!open) setCreatedSecret(null);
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
              value={createdSecret ?? ""}
              className="font-mono text-xs"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void copySecret()}
            >
              <Copy className="h-4 w-4" />
              <span>{t.actions.copy}</span>
            </Button>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => setCreatedSecret(null)}>
              {t.actions.close}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function WebhooksPage() {
  return (
    <React.Suspense
      fallback={
        <div className="h-40 animate-pulse rounded-[8px] border border-border bg-card" />
      }
    >
      <WebhooksContent />
    </React.Suspense>
  );
}
