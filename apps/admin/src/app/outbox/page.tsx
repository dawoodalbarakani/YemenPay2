"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { RefreshCw, RotateCcw } from "lucide-react";
import { useAdmin } from "@/components/admin-providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatDateTime, statusTextClass } from "@/lib/utils";

interface OutboxEvent {
  id: string;
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  status: string;
  attempts: number;
  lastError: string | null;
  updatedAt: string;
}

interface WebhookDelivery {
  id: string;
  endpointId: string;
  eventType: string;
  status: string;
  responseCode: number | null;
  attempts: number;
  createdAt: string;
}

export default function OutboxPage() {
  const { t, locale, apiFetch } = useAdmin();
  const [events, setEvents] = useState<OutboxEvent[]>([]);
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [replayingId, setReplayingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<{
        events: OutboxEvent[];
        deliveries: WebhookDelivery[];
      }>("/api/v1/dev/admin/outbox");
      setEvents(res.events);
      setDeliveries(res.deliveries);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, t.common.error]);

  useEffect(() => {
    void load();
  }, [load]);

  async function replayEvent(ev: OutboxEvent) {
    setReplayingId(ev.id);
    try {
      await apiFetch(`/api/v1/dev/admin/outbox/${ev.id}/replay`, {
        method: "POST",
      });
      toast.success(
        locale === "ar"
          ? `تمت إعادة إرسال الحدث ${ev.id}`
          : `Replayed outbox event ${ev.id}`,
      );
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setReplayingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.outbox.title}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t.outbox.subtitle}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
          <span>{t.common.refresh}</span>
        </Button>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>{t.outbox.outboxTitle}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {events.length === 0 ? (
            <p className="p-5 pt-0 text-sm text-muted-foreground">
              {t.outbox.none}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.outbox.eventType}</TableHead>
                  <TableHead>{t.outbox.aggregate}</TableHead>
                  <TableHead className="text-end">
                    {t.outbox.attempts}
                  </TableHead>
                  <TableHead>{t.outbox.status}</TableHead>
                  <TableHead>{t.outbox.lastError}</TableHead>
                  <TableHead>{t.outbox.updated}</TableHead>
                  <TableHead className="text-end" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {events.map((ev) => {
                  const canReplay =
                    ev.status !== "completed" &&
                    ev.aggregateType === "webhook_delivery";
                  const blockedPayment =
                    ev.status !== "completed" &&
                    ev.aggregateType === "payment_attempt";
                  return (
                    <TableRow key={ev.id}>
                      <TableCell className="font-mono text-xs font-medium">
                        {ev.eventType}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {ev.aggregateType} · {ev.aggregateId}
                      </TableCell>
                      <TableCell className="text-end font-mono tabular-nums">
                        {ev.attempts}
                      </TableCell>
                      <TableCell>
                        <span
                          className={`text-xs font-medium capitalize ${statusTextClass(ev.status)}`}
                        >
                          {ev.status}
                        </span>
                      </TableCell>
                      <TableCell className="max-w-xs truncate text-xs text-muted-foreground">
                        {ev.lastError || "—"}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {formatDateTime(ev.updatedAt, locale)}
                      </TableCell>
                      <TableCell className="text-end">
                        {canReplay ? (
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={replayingId === ev.id}
                            onClick={() => void replayEvent(ev)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>
                              {locale === "ar" ? "إعادة إرسال" : "Replay"}
                            </span>
                          </Button>
                        ) : blockedPayment ? (
                          <span className="text-xs text-[#986f0b] dark:text-[#f7b955]">
                            {locale === "ar" ? "طابق يدوياً" : "Reconcile first"}
                          </span>
                        ) : null}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.outbox.deliveriesTitle}</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {deliveries.length === 0 ? (
            <p className="p-5 pt-0 text-sm text-muted-foreground">
              {t.outbox.none}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t.outbox.deliveryId}</TableHead>
                  <TableHead>{t.outbox.endpoint}</TableHead>
                  <TableHead>{t.outbox.eventType}</TableHead>
                  <TableHead className="text-end">
                    {t.outbox.httpStatus}
                  </TableHead>
                  <TableHead className="text-end">
                    {t.outbox.attempts}
                  </TableHead>
                  <TableHead>{t.outbox.status}</TableHead>
                  <TableHead>{t.outbox.created}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-mono text-xs">{d.id}</TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground">
                      {d.endpointId}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      {d.eventType}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {d.responseCode ?? "—"}
                    </TableCell>
                    <TableCell className="text-end font-mono tabular-nums">
                      {d.attempts}
                    </TableCell>
                    <TableCell>
                      <span
                        className={`text-xs font-medium capitalize ${statusTextClass(d.status)}`}
                      >
                        {d.status}
                      </span>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {formatDateTime(d.createdAt, locale)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
