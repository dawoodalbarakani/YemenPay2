"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowLeft, Copy, ShieldCheck, Webhook } from "lucide-react";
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

const EVENT_OPTIONS = [
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "payment.dispute_opened",
  "payment.dispute_resolved",
  "payment.expired",
] as const;

export default function NewWebhookPage() {
  const { merchantId, locale, t } = useApp();
  const [url, setUrl] = React.useState("");
  const [events, setEvents] = React.useState<string[]>([
    "payment.succeeded",
    "payment.failed",
  ]);
  const [saving, setSaving] = React.useState(false);
  const [createdEndpointId, setCreatedEndpointId] = React.useState<
    string | null
  >(null);
  const [createdSecret, setCreatedSecret] = React.useState<string | null>(null);

  const toggleEvent = (eventType: string) => {
    setEvents((prev) =>
      prev.includes(eventType)
        ? prev.filter((item) => item !== eventType)
        : [...prev, eventType],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setCreatedEndpointId(data.endpoint?.id ?? null);
      setCreatedSecret(data.signingSecret ?? null);
      toast.success(
        locale === "ar"
          ? "تم تسجيل نقطة الويب هوك بنجاح"
          : "Webhook endpoint registered",
      );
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/webhooks" className="hover:text-foreground">
              {t.webhooks.heading}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">{t.webhooks.newTitle}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.webhooks.newTitle}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t.webhooks.subheading}
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/webhooks">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.actions.back}</span>
          </Link>
        </Button>
      </div>

      {createdSecret ? (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#107c10] dark:text-[#54b054]" />
              <span>{t.webhooks.secretTitle}</span>
            </CardTitle>
            <CardDescription>{t.webhooks.secretDesc}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center gap-2">
              <Input
                readOnly
                value={createdSecret}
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
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" asChild>
                <Link href="/webhooks">{t.actions.back}</Link>
              </Button>
              {createdEndpointId ? (
                <Button asChild>
                  <Link href={`/webhooks/${createdEndpointId}`}>
                    {t.actions.manage}
                  </Link>
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="max-w-2xl">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Webhook className="h-4 w-4 text-primary" />
              <span>{t.webhooks.newTitle}</span>
            </CardTitle>
            <CardDescription>{t.webhooks.subheading}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="space-y-1.5">
                <Label htmlFor="new-wh-url">{t.webhooks.urlLabel}</Label>
                <Input
                  id="new-wh-url"
                  type="url"
                  required
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  placeholder="https://hooks.merchant.example/yemenpay"
                />
              </div>

              <div className="space-y-2">
                <Label>{t.webhooks.eventsLabel}</Label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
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

              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Button type="button" variant="outline" asChild>
                  <Link href="/webhooks">{t.actions.cancelAction}</Link>
                </Button>
                <Button type="submit" disabled={saving || events.length === 0}>
                  {t.actions.registerWebhook}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
