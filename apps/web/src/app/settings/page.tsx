"use client";

import * as React from "react";
import {
  ArrowUpRight,
  Building2,
  Copy,
  Gauge,
  KeyRound,
  Plus,
  Save,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { useApp, type ThemeMode } from "@/components/providers";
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
  formatDateTime,
  formatMinorAmount,
  statusTextClass,
} from "@/lib/utils";

interface ApiKeyRow {
  id: string;
  merchantId: string;
  label: string;
  keyPrefix: string;
  status: string;
  createdAt: string;
  revokedAt: string | null;
}

interface MerchantProfile {
  merchantId: string;
  supportEmail: string;
  supportPhone: string;
  websiteUrl: string | null;
  defaultCurrency: "YER" | "USD" | "SAR";
  receiptFooter: string | null;
  kycTier: string;
  dailyLimitMinor: number;
  updatedAt: string;
}

interface DailyUtilization {
  todayVolumeMinor: number;
  dailyLimitMinor: number;
  remainingMinor: number;
  percentUsed: number;
  exceeded: boolean;
}

function tierDisplayLabel(tier: string, locale: "en" | "ar"): string {
  switch (tier) {
    case "sandbox_tier_2":
      return locale === "ar" ? "الفئة 2 (موثق)" : "Tier 2 (Verified)";
    case "sandbox_enterprise":
      return locale === "ar" ? "مؤسسي (تجريبي)" : "Enterprise Sandbox";
    default:
      return locale === "ar" ? "الفئة 1 (مبتدئ)" : "Tier 1 (Starter)";
  }
}

export default function SettingsPage() {
  const {
    locale,
    setLocale,
    t,
    theme,
    setTheme,
    merchants,
    merchantId,
    setMerchantId,
  } = useApp();

  const [apiKeys, setApiKeys] = React.useState<ApiKeyRow[]>([]);
  const [keysLoading, setKeysLoading] = React.useState(true);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [label, setLabel] = React.useState("");
  const [creating, setCreating] = React.useState(false);
  const [plainKey, setPlainKey] = React.useState<string | null>(null);
  const [verifyInput, setVerifyInput] = React.useState("");
  const [verifying, setVerifying] = React.useState(false);
  const [verifyResult, setVerifyResult] = React.useState<{
    valid: boolean;
    label?: string;
    keyPrefix?: string;
    reason?: string;
  } | null>(null);

  const [profile, setProfile] = React.useState<MerchantProfile | null>(null);
  const [utilization, setUtilization] = React.useState<DailyUtilization | null>(
    null,
  );
  const [profileLoading, setProfileLoading] = React.useState(true);
  const [profileSaving, setProfileSaving] = React.useState(false);
  const [supportEmail, setSupportEmail] = React.useState("");
  const [supportPhone, setSupportPhone] = React.useState("");
  const [websiteUrl, setWebsiteUrl] = React.useState("");
  const [defaultCurrency, setDefaultCurrency] = React.useState<
    "YER" | "USD" | "SAR"
  >("YER");
  const [receiptFooter, setReceiptFooter] = React.useState("");

  const loadKeys = React.useCallback(async () => {
    setKeysLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/api-keys?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const data = await res.json();
        setApiKeys(data.apiKeys ?? []);
      }
    } finally {
      setKeysLoading(false);
    }
  }, [merchantId]);

  const loadProfile = React.useCallback(async () => {
    setProfileLoading(true);
    try {
      const res = await fetch(
        `/api/v1/dev/merchant-profile?merchantId=${encodeURIComponent(merchantId)}`,
        { cache: "no-store" },
      );
      if (res.ok) {
        const data = await res.json();
        const prof: MerchantProfile | undefined = data.profile;
        if (prof) {
          setProfile(prof);
          setSupportEmail(prof.supportEmail ?? "");
          setSupportPhone(prof.supportPhone ?? "");
          setWebsiteUrl(prof.websiteUrl ?? "");
          setDefaultCurrency(prof.defaultCurrency ?? "YER");
          setReceiptFooter(prof.receiptFooter ?? "");
        }
        setUtilization(data.utilization ?? null);
      }
    } finally {
      setProfileLoading(false);
    }
  }, [merchantId]);

  React.useEffect(() => {
    void loadKeys();
    void loadProfile();
  }, [loadKeys, loadProfile]);

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    try {
      const res = await fetch("/api/v1/dev/api-keys", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantId, label }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Failed to issue API key",
        );
      }
      setCreateOpen(false);
      setLabel("");
      setPlainKey(data.plainKey ?? null);
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create key");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (key: ApiKeyRow) => {
    try {
      const res = await fetch(`/api/v1/dev/api-keys/${key.id}/revoke`, {
        method: "POST",
      });
      if (!res.ok) throw new Error("Failed to revoke key");
      toast.success(
        locale === "ar"
          ? `تم إلغاء المفتاح ${key.label}`
          : `Revoked key "${key.label}"`,
      );
      await loadKeys();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Revoke failed");
    }
  };

  const copyPlainKey = async () => {
    if (!plainKey) return;
    await navigator.clipboard.writeText(plainKey);
    toast.success(locale === "ar" ? "تم النسخ" : "API key copied");
  };

  const handleVerifyKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifying(true);
    setVerifyResult(null);
    try {
      const res = await fetch("/api/v1/dev/api-keys/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantId, apiKey: verifyInput }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Verification failed",
        );
      }
      setVerifyResult(data);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setVerifying(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileSaving(true);
    try {
      const res = await fetch("/api/v1/dev/merchant-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          supportEmail,
          supportPhone,
          websiteUrl: websiteUrl.trim() || null,
          defaultCurrency,
          receiptFooter: receiptFooter.trim() || null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.message === "string"
            ? data.message
            : "Failed to save profile",
        );
      }
      if (data.profile) setProfile(data.profile);
      if (data.utilization) setUtilization(data.utilization);
      toast.success(t.settings.profileSaved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    } finally {
      setProfileSaving(false);
    }
  };

  const themeOptions: Array<{ value: ThemeMode; label: string }> = [
    { value: "light", label: t.actions.lightMode },
    { value: "dark", label: t.actions.darkMode },
    { value: "system", label: t.actions.systemMode },
  ];
  const statusLabel = (s: string) => t.status[s as keyof typeof t.status] ?? s;

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-semibold tracking-tight">
          {t.settings.heading}
        </h1>
        <p className="text-sm text-muted-foreground">{t.settings.subheading}</p>
      </div>

      <Card>
        <CardContent className="space-y-6 pt-6">
          <div className="space-y-2">
            <Label htmlFor="settings-merchant">
              {t.settings.merchantLabel}
            </Label>
            <select
              id="settings-merchant"
              value={merchantId}
              onChange={(e) => setMerchantId(e.target.value)}
              className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
            >
              {merchants.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.city})
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label>{t.settings.languageLabel}</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                variant={locale === "en" ? "default" : "outline"}
                onClick={() => setLocale("en")}
              >
                English (LTR)
              </Button>
              <Button
                type="button"
                variant={locale === "ar" ? "default" : "outline"}
                onClick={() => setLocale("ar")}
              >
                العربية (RTL)
              </Button>
            </div>
          </div>

          <div className="space-y-2">
            <Label>{t.settings.themeLabel}</Label>
            <div className="flex flex-wrap gap-2">
              {themeOptions.map((opt) => (
                <Button
                  key={opt.value}
                  type="button"
                  variant={theme === opt.value ? "default" : "outline"}
                  onClick={() => setTheme(opt.value)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-primary" />
            <span>{t.settings.profileTitle}</span>
          </CardTitle>
          <CardDescription>{t.settings.profileDesc}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {profile && utilization ? (
            <div className="rounded-[4px] border border-border bg-secondary/40 p-4 space-y-3">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t.settings.kycTierLabel}
                  </p>
                  <p className="mt-0.5 text-sm font-semibold text-foreground">
                    {tierDisplayLabel(profile.kycTier, locale)}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t.settings.dailyUsedLabel}
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {formatMinorAmount(
                      utilization.todayVolumeMinor,
                      profile.defaultCurrency,
                      locale,
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">
                    {t.settings.dailyLimitLabel}
                  </p>
                  <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-foreground">
                    {formatMinorAmount(
                      utilization.dailyLimitMinor,
                      profile.defaultCurrency,
                      locale,
                    )}
                  </p>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Gauge className="h-3.5 w-3.5" />
                    <span>
                      {t.settings.remainingLabel}:{" "}
                      <span className="font-mono tabular-nums text-foreground">
                        {formatMinorAmount(
                          utilization.remainingMinor,
                          profile.defaultCurrency,
                          locale,
                        )}
                      </span>
                    </span>
                  </span>
                  <span className="font-mono tabular-nums">
                    {utilization.percentUsed}%
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={utilization.percentUsed}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="h-2 w-full overflow-hidden rounded-[2px] bg-muted"
                >
                  <svg
                    viewBox="0 0 100 4"
                    preserveAspectRatio="none"
                    className="block h-full w-full"
                    aria-hidden="true"
                  >
                    <rect
                      x="0"
                      y="0"
                      width={Math.min(
                        100,
                        Math.max(0, utilization.percentUsed),
                      )}
                      height="4"
                      className={
                        utilization.exceeded
                          ? "fill-[#c50f1f]"
                          : "fill-[#0f6cbd]"
                      }
                    />
                  </svg>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              {profileLoading ? "..." : "—"}
            </p>
          )}

          <form onSubmit={handleSaveProfile} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-email">{t.settings.supportEmail}</Label>
                <Input
                  id="profile-email"
                  type="email"
                  required
                  value={supportEmail}
                  onChange={(e) => setSupportEmail(e.target.value)}
                  placeholder="support@merchant.example"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-phone">{t.settings.supportPhone}</Label>
                <Input
                  id="profile-phone"
                  required
                  value={supportPhone}
                  onChange={(e) => setSupportPhone(e.target.value)}
                  placeholder="+967 1 200 000"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="profile-website">{t.settings.websiteUrl}</Label>
                <Input
                  id="profile-website"
                  type="url"
                  value={websiteUrl}
                  onChange={(e) => setWebsiteUrl(e.target.value)}
                  placeholder="https://merchant.example"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="profile-currency">
                  {t.settings.defaultCurrency}
                </Label>
                <select
                  id="profile-currency"
                  value={defaultCurrency}
                  onChange={(e) =>
                    setDefaultCurrency(e.target.value as "YER" | "USD" | "SAR")
                  }
                  className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                >
                  <option value="YER">YER</option>
                  <option value="SAR">SAR</option>
                  <option value="USD">USD</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="profile-footer">{t.settings.receiptFooter}</Label>
              <Input
                id="profile-footer"
                maxLength={160}
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                placeholder="Thank you for paying with YemenPay Sandbox"
              />
            </div>

            <div className="flex justify-end">
              <Button
                type="submit"
                disabled={profileSaving || profileLoading || !supportEmail}
              >
                <Save className="h-4 w-4" />
                <span>{t.settings.saveProfile}</span>
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-primary" />
              <span>
                {locale === "ar" ? "مفاتيح API التجريبية" : "Sandbox API Keys"}
              </span>
            </CardTitle>
            <CardDescription className="mt-1">
              {locale === "ar"
                ? "تُحفظ بصمة SHA-256 فقط في SQLite ولا يُعرض المفتاح الخام إلا مرة واحدة."
                : "Only SHA-256 hashes are stored in SQLite. Plain keys are shown once on creation."}
            </CardDescription>
          </div>
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            <span>{t.actions.generateKey}</span>
          </Button>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{locale === "ar" ? "التسمية" : "Label"}</TableHead>
                <TableHead>{locale === "ar" ? "البادئة" : "Prefix"}</TableHead>
                <TableHead>{locale === "ar" ? "الحالة" : "Status"}</TableHead>
                <TableHead>{locale === "ar" ? "الإنشاء" : "Created"}</TableHead>
                <TableHead className="text-end" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {apiKeys.map((k) => (
                <TableRow key={k.id}>
                  <TableCell className="text-sm font-medium">
                    {k.label}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {k.keyPrefix}
                  </TableCell>
                  <TableCell
                    className={`text-sm font-medium ${statusTextClass(k.status)}`}
                  >
                    {statusLabel(k.status)}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground tabular-nums">
                    {formatDateTime(k.createdAt, locale)}
                  </TableCell>
                  <TableCell className="text-end">
                    {k.status === "active" ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void handleRevoke(k)}
                      >
                        {t.actions.revoke}
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
              {!apiKeys.length ? (
                <TableRow>
                  <TableCell
                    colSpan={5}
                    className="py-8 text-center text-sm text-muted-foreground"
                  >
                    {keysLoading
                      ? "..."
                      : locale === "ar"
                        ? "لا توجد مفاتيح تجريبية بعد."
                        : "No sandbox API keys issued yet."}
                  </TableCell>
                </TableRow>
              ) : null}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.actions.verifyKey}</CardTitle>
          <CardDescription>
            {locale === "ar"
              ? "اختبر مفتاح API التجريبي مقابل بصمة SHA-256 المحفوظة للتاجر النشط."
              : "Test a sandbox API key against the server-stored SHA-256 hash for the active merchant."}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form
            onSubmit={handleVerifyKey}
            className="flex flex-col gap-2 sm:flex-row"
          >
            <Input
              value={verifyInput}
              onChange={(e) => setVerifyInput(e.target.value)}
              placeholder="yp_sbx_..."
              className="font-mono text-xs flex-1"
            />
            <Button
              type="submit"
              variant="outline"
              disabled={verifying || verifyInput.trim().length < 10}
            >
              {t.actions.verifyKey}
            </Button>
          </form>
          {verifyResult ? (
            <p
              className={
                verifyResult.valid
                  ? "rounded-[4px] border border-[#107c10]/30 bg-[#dff6dd] px-3 py-2 text-xs text-[#0b5a0b] dark:border-[#54b054]/30 dark:bg-[#1a331a] dark:text-[#a8e0a8]"
                  : "rounded-[4px] border border-[#c50f1f]/30 bg-[#fde7e9] px-3 py-2 text-xs text-[#8e0b16] dark:border-[#f1707b]/30 dark:bg-[#3d1a1e] dark:text-[#f5b4ba]"
              }
            >
              {verifyResult.valid
                ? `${locale === "ar" ? "مفتاح صالح:" : "Valid active key:"} ${verifyResult.label} (${verifyResult.keyPrefix})`
                : verifyResult.reason ||
                  (locale === "ar" ? "مفتاح غير صالح" : "Invalid API key")}
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t.settings.localDbTitle}</CardTitle>
          <CardDescription>{t.settings.localDbDesc}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="outline">
            <a href="/admin">
              <ShieldCheck className="h-4 w-4" />
              <span>{t.nav.adminConsole}</span>
              <ArrowUpRight className="h-4 w-4" />
            </a>
          </Button>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t.actions.generateKey}</DialogTitle>
            <DialogDescription>
              {locale === "ar"
                ? "أدخل تسمية واضحة لهذا المفتاح التجريبي."
                : "Give this sandbox key a descriptive label (e.g. Storefront backend)."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateKey} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="api-key-label">
                {locale === "ar" ? "تسمية المفتاح" : "Key label"}
              </Label>
              <Input
                id="api-key-label"
                required
                minLength={3}
                maxLength={80}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Checkout server sandbox"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                {t.actions.close}
              </Button>
              <Button
                type="submit"
                disabled={creating || label.trim().length < 3}
              >
                {t.actions.generateKey}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(plainKey)}
        onOpenChange={(open) => {
          if (!open) setPlainKey(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {locale === "ar" ? "انسخ مفتاح API الآن" : "Copy API key now"}
            </DialogTitle>
            <DialogDescription>
              {locale === "ar"
                ? "لن يظهر هذا المفتاح مرة أخرى بعد إغلاق النافذة."
                : "For security, this sandbox key is shown only once."}
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={plainKey ?? ""}
              className="font-mono text-xs"
            />
            <Button
              type="button"
              variant="outline"
              onClick={() => void copyPlainKey()}
            >
              <Copy className="h-4 w-4" />
              <span>{t.actions.copy}</span>
            </Button>
          </div>
          <div className="flex justify-end">
            <Button type="button" onClick={() => setPlainKey(null)}>
              {t.actions.close}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
