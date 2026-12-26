"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Building2, CheckCircle2, ShieldCheck, Wallet } from "lucide-react";
import { toast } from "sonner";
import { useApp } from "@/components/providers";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const PAYOUT_RAILS = [
  { code: "kuraimi_bank", label: "Kuraimi Bank (Corporate)", type: "bank", icon: Building2 },
  { code: "cac_bank", label: "CAC Bank", type: "bank", icon: Building2 },
  { code: "jawali_wallet", label: "Jawali Business Wallet", type: "wallet", icon: Wallet },
  { code: "flosak_wallet", label: "Floosak Merchant Wallet", type: "wallet", icon: Wallet },
] as const;

export default function NewPayoutAccountPage() {
  const router = useRouter();
  const { merchantId, locale, t } = useApp();

  const [railCode, setRailCode] = React.useState<string>("kuraimi_bank");
  const [currency, setCurrency] = React.useState<string>("YER");
  const [accountLabel, setAccountLabel] = React.useState("");
  const [beneficiaryName, setBeneficiaryName] = React.useState("");
  const [accountNumber, setAccountNumber] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);

  const selectedRail = PAYOUT_RAILS.find((r) => r.code === railCode) ?? PAYOUT_RAILS[0];
  const IconComponent = selectedRail.icon;

  const maskedPreview = React.useMemo(() => {
    const trimmed = accountNumber.trim();
    if (!trimmed) return "•••• •••• ••••";
    if (trimmed.length <= 4) return `•••• ${trimmed}`;
    return `•••• •••• ${trimmed.slice(-4)}`;
  }, [accountNumber]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountLabel.trim() || !beneficiaryName.trim() || !accountNumber.trim()) {
      toast.error(locale === "ar" ? "يرجى تعبئة جميع الحقول المطلوبة" : "Please fill in all required fields");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/dev/payout-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantId,
          railCode,
          accountLabel: accountLabel.trim(),
          beneficiaryName: beneficiaryName.trim(),
          accountNumber: accountNumber.trim(),
          currency,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.message ?? (locale === "ar" ? "تعذر حفظ حساب الصرف" : "Could not add payout destination"));
        return;
      }

      toast.success(
        locale === "ar"
          ? "تم تسجيل وجهة الصرف وبانتظار اعتماد الإدارة"
          : "Payout destination registered and pending admin verification",
      );
      router.push("/settlements");
    } catch {
      toast.error(locale === "ar" ? "حدث خطأ غير متوقع أثناء الحفظ" : "An unexpected error occurred");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center gap-3">
        <Link href="/settlements">
          <Button variant="outline" size="sm" className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            <span>{t.actions.back}</span>
          </Button>
        </Link>
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight">
            {t.settlements.newAccountTitle}
          </h1>
          <p className="text-sm text-muted-foreground">
            {t.settlements.newAccountDesc}
          </p>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-5">
        <div className="md:col-span-3">
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                {locale === "ar" ? "بيانات الحساب والجهة" : "Destination Details"}
              </CardTitle>
              <CardDescription>
                {locale === "ar"
                  ? "أدخل تفاصيل الحساب المصرفي أو المحفظة لاستلام مبالغ المقاصة الصافية."
                  : "Provide bank or wallet credentials to receive daily or on-demand clearing settlements."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="space-y-1.5">
                  <Label htmlFor="railCode">{t.settlements.railLabel}</Label>
                  <select
                    id="railCode"
                    value={railCode}
                    onChange={(e) => setRailCode(e.target.value)}
                    className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                  >
                    {PAYOUT_RAILS.map((r) => (
                      <option key={r.code} value={r.code}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="currency">{t.payments.currencyLabel}</Label>
                  <select
                    id="currency"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    className="flex h-10 w-full rounded-[4px] border border-input border-b-border-strong bg-card px-3 text-sm text-foreground focus-visible:outline-none focus-visible:border-b-primary focus-visible:shadow-[inset_0_-2px_0_0_var(--primary)]"
                  >
                    <option value="YER">YER (Yemeni Rial)</option>
                    <option value="USD">USD (US Dollar)</option>
                    <option value="SAR">SAR (Saudi Riyal)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="accountLabel">{t.settlements.accountLabelField}</Label>
                  <Input
                    id="accountLabel"
                    required
                    minLength={4}
                    maxLength={100}
                    value={accountLabel}
                    onChange={(e) => setAccountLabel(e.target.value)}
                    placeholder={t.settlements.accountLabelPlaceholder}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {locale === "ar"
                      ? "اسم تعريفي داخلي للتمييز بين حسابات المنشأة."
                      : "Internal descriptor for team reconciliation and dispatch."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="beneficiaryName">{t.settlements.beneficiaryLabel}</Label>
                  <Input
                    id="beneficiaryName"
                    required
                    minLength={3}
                    maxLength={100}
                    value={beneficiaryName}
                    onChange={(e) => setBeneficiaryName(e.target.value)}
                    placeholder={locale === "ar" ? "مثال: شركة النصر للتجارة ذ.م.م" : "e.g. Al-Nasr Trading Co. LLC"}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {locale === "ar"
                      ? "يجب أن يتطابق الاسم التجاري مع السجل المصرفي الرسمي."
                      : "Legal entity name exactly as registered with the financial institution."}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="accountNumber">{t.settlements.accountNumberLabel}</Label>
                  <Input
                    id="accountNumber"
                    required
                    minLength={4}
                    maxLength={34}
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    placeholder={t.settlements.accountNumberPlaceholder}
                    className="font-mono text-sm tracking-wider"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {locale === "ar"
                      ? "يتم تشفير وتخزين آخر 4 أرقام فقط في سجلات المنظومة لحماية البيانات."
                      : "Only the last 4 digits are stored in clearing records for privacy and PCI isolation."}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-3 pt-3">
                  <Link href="/settlements">
                    <Button type="button" variant="outline">
                      {t.actions.cancelAction}
                    </Button>
                  </Link>
                  <Button type="submit" disabled={submitting}>
                    {submitting ? "..." : t.settlements.addAccount}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4 md:col-span-2">
          <Card className="border border-border bg-card">
            <CardHeader className="pb-3">
              <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {locale === "ar" ? "معاينة بطاقة الوجهة" : "Destination Card Preview"}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-[4px] border border-border/80 bg-background/50 p-4 space-y-3">
                <div className="flex items-start justify-between">
                  <div className="flex items-center gap-2">
                    <div className="rounded-[4px] border border-border bg-card p-1.5 text-primary">
                      <IconComponent className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-foreground">
                        {accountLabel.trim() || (locale === "ar" ? "حساب تسوية تجريبي" : "Operational Account")}
                      </p>
                      <p className="text-[11px] font-mono text-muted-foreground uppercase">
                        {selectedRail.label}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-[3px] border border-[#f7b955]/40 bg-[#fff8eb] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#8a5d00] dark:border-[#f7b955]/20 dark:bg-[#3a2a12] dark:text-[#f7d288]">
                    {locale === "ar" ? "قيد التدقيق" : "Pending Verification"}
                  </span>
                </div>

                <div className="space-y-1.5 border-t border-border pt-3 text-xs">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{locale === "ar" ? "المستفيد" : "Beneficiary"}:</span>
                    <span className="font-medium text-foreground truncate max-w-[150px]">
                      {beneficiaryName.trim() || "—"}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{locale === "ar" ? "رقم الحساب" : "Account"}:</span>
                    <span className="font-mono text-foreground">{maskedPreview}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{locale === "ar" ? "العملة" : "Currency"}:</span>
                    <span className="font-mono font-medium text-primary">{currency}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-[4px] border border-border/80 bg-muted/40 p-3 text-xs text-muted-foreground space-y-2">
                <div className="flex items-center gap-1.5 font-medium text-foreground">
                  <ShieldCheck className="h-4 w-4 text-primary" />
                  <span>{locale === "ar" ? "التوافق التنظيمي والمقاصة" : "Regulatory Safeguards"}</span>
                </div>
                <p className="text-[11px] leading-relaxed">
                  {locale === "ar"
                    ? "وفقاً لتعليمات البنك المركزي اليمني، تخضع حسابات الصرف لمطابقة هوية المنشأة قبل تنفيذ أول دفعة تسوية تلقائية."
                    : "In accordance with Central Bank of Yemen oversight, payout accounts require operator KYC matching prior to dispatching net clearing balances."}
                </p>
                <div className="flex items-center gap-1.5 pt-1 text-[11px] text-primary">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>{locale === "ar" ? "قيد محاسبي مزدوج ومتوازن" : "Balanced memorandum ledger"}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
