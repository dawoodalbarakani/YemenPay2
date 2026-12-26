"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Building2, Plus } from "lucide-react";
import { toast } from "sonner";
import { useAdmin } from "@/components/admin-providers";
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
import { Textarea } from "@/components/ui/textarea";

export default function NewMerchantPage() {
  const router = useRouter();
  const { t, locale, apiFetch } = useAdmin();
  const [name, setName] = useState("");
  const [city, setCity] = useState("Sanaa");
  const [businessType, setBusinessType] = useState("retail");
  const [status, setStatus] = useState<"active" | "pending">("active");
  const [kycTier, setKycTier] = useState("sandbox_tier_1");
  const [dailyLimitMinor, setDailyLimitMinor] = useState("10000000");
  const [reason, setReason] = useState("Initial merchant sandbox onboarding");
  const [creating, setCreating] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCreating(true);
    try {
      const created = await apiFetch<{
        merchant: { id: string; name: string };
      }>("/api/v1/dev/admin/merchants", {
        method: "POST",
        body: JSON.stringify({
          name,
          city,
          businessType,
          status,
        }),
      });

      const parsedLimit = Number.parseInt(dailyLimitMinor, 10);
      if (
        (kycTier !== "sandbox_tier_1" || parsedLimit !== 10_000_000) &&
        Number.isSafeInteger(parsedLimit) &&
        parsedLimit >= 100_000
      ) {
        await apiFetch(
          `/api/v1/dev/admin/merchants/${created.merchant.id}/limits`,
          {
            method: "PATCH",
            body: JSON.stringify({
              kycTier,
              dailyLimitMinor: parsedLimit,
              reason:
                reason.trim().length >= 8
                  ? reason
                  : "Initial onboarding KYC limits",
            }),
          },
        );
      }

      toast.success(
        locale === "ar"
          ? `تم إضافة التاجر ${created.merchant.name}`
          : `Onboarded ${created.merchant.name}`,
      );
      router.push(`/merchants/${created.merchant.id}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t.common.error);
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/merchants" className="hover:text-foreground">
              {t.merchants.title}
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">{t.merchants.onboardTitle}</span>
          </div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.merchants.onboardTitle}
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t.merchants.onboardDesc}
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link href="/merchants">
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" />
            <span>{t.merchants.back}</span>
          </Link>
        </Button>
      </div>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            <span>{t.merchants.onboardTitle}</span>
          </CardTitle>
          <CardDescription>{t.merchants.onboardDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-5">
            <div className="space-y-1.5">
              <Label htmlFor="onboard-name">{t.merchants.name}</Label>
              <Input
                id="onboard-name"
                required
                minLength={3}
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Mukalla Coffee Roasters"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="onboard-city">{t.merchants.city}</Label>
                <Input
                  id="onboard-city"
                  required
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="onboard-type">{t.merchants.businessType}</Label>
                <select
                  id="onboard-type"
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="retail">retail</option>
                  <option value="healthcare">healthcare</option>
                  <option value="education">education</option>
                  <option value="ecommerce">ecommerce</option>
                  <option value="telecom">telecom</option>
                  <option value="hospitality">hospitality</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="onboard-status">{t.merchants.status}</Label>
                <select
                  id="onboard-status"
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value as "active" | "pending")
                  }
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="active">{t.merchants.active}</option>
                  <option value="pending">{t.merchants.pending}</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="onboard-tier">{t.merchants.kycTier}</Label>
                <select
                  id="onboard-tier"
                  value={kycTier}
                  onChange={(e) => setKycTier(e.target.value)}
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="sandbox_tier_1">{t.merchants.tier1}</option>
                  <option value="sandbox_tier_2">{t.merchants.tier2}</option>
                  <option value="sandbox_enterprise">
                    {t.merchants.tierEnterprise}
                  </option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="onboard-limit">
                  {t.merchants.dailyLimitMinorLabel}
                </Label>
                <Input
                  id="onboard-limit"
                  type="number"
                  required
                  min={100000}
                  max={500000000000}
                  step={1000}
                  value={dailyLimitMinor}
                  onChange={(e) => setDailyLimitMinor(e.target.value)}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="onboard-reason">{t.merchants.reasonLabel}</Label>
              <Textarea
                id="onboard-reason"
                required
                minLength={8}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <Button type="button" variant="outline" asChild>
                <Link href="/merchants">{t.merchants.cancel}</Link>
              </Button>
              <Button
                type="submit"
                disabled={
                  creating || name.trim().length < 3 || reason.trim().length < 8
                }
              >
                <Plus className="h-4 w-4" />
                <span>{t.merchants.createButton}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
