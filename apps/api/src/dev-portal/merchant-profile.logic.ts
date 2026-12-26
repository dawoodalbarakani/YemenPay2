export const ALLOWED_PROFILE_CURRENCIES = new Set(["YER", "USD", "SAR"]);
export const ALLOWED_KYC_TIERS = new Set([
  "sandbox_tier_1",
  "sandbox_tier_2",
  "sandbox_enterprise",
]);

export interface MerchantProfilePatchInput {
  supportEmail?: string;
  supportPhone?: string;
  websiteUrl?: string | null;
  defaultCurrency?: string;
  receiptFooter?: string | null;
}

export interface ValidatedMerchantProfilePatch {
  supportEmail: string;
  supportPhone: string;
  websiteUrl: string | null;
  defaultCurrency: "YER" | "USD" | "SAR";
  receiptFooter: string | null;
}

function isPrivateOrLocalHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  if (
    lower === "localhost" ||
    lower === "127.0.0.1" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  if (/^10\./.test(lower) || /^192\.168\./.test(lower)) return true;
  const m172 = /^172\.(\d+)\./.exec(lower);
  if (m172) {
    const second = Number.parseInt(m172[1] ?? "0", 10);
    if (second >= 16 && second <= 31) return true;
  }
  return false;
}

export function validateMerchantProfileUpdate(
  input: MerchantProfilePatchInput,
):
  | { ok: true; value: ValidatedMerchantProfilePatch }
  | { ok: false; error: string } {
  const supportEmail = (input.supportEmail ?? "").trim().toLowerCase();
  if (
    !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(supportEmail) ||
    supportEmail.length > 160
  ) {
    return { ok: false, error: "Valid support email address is required" };
  }

  const supportPhone = (input.supportPhone ?? "").trim();
  if (!/^[+\d][\d\s-]{6,22}$/.test(supportPhone)) {
    return { ok: false, error: "Valid support phone number is required" };
  }

  const rawWebsite = (input.websiteUrl ?? "").trim();
  let websiteUrl: string | null = null;
  if (rawWebsite) {
    let parsed: URL;
    try {
      parsed = new URL(rawWebsite);
    } catch {
      return { ok: false, error: "Website URL must be a valid HTTPS URL" };
    }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) {
      return {
        ok: false,
        error: "Website URL must use https:// without embedded credentials",
      };
    }
    if (isPrivateOrLocalHostname(parsed.hostname)) {
      return { ok: false, error: "Website URL must reference a public domain" };
    }
    websiteUrl = parsed.toString().slice(0, 240);
  }

  const defaultCurrency = (input.defaultCurrency ?? "YER").trim().toUpperCase();
  if (!ALLOWED_PROFILE_CURRENCIES.has(defaultCurrency)) {
    return { ok: false, error: "Default currency must be YER, USD, or SAR" };
  }

  const rawFooter = (input.receiptFooter ?? "").trim();
  if (rawFooter.length > 160) {
    return {
      ok: false,
      error: "Receipt footer must be 160 characters or fewer",
    };
  }

  return {
    ok: true,
    value: {
      supportEmail,
      supportPhone,
      websiteUrl,
      defaultCurrency: defaultCurrency as "YER" | "USD" | "SAR",
      receiptFooter: rawFooter || null,
    },
  };
}

export function evaluateDailyLimitUtilization(params: {
  todayVolumeMinor: number;
  dailyLimitMinor: number;
}): {
  todayVolumeMinor: number;
  dailyLimitMinor: number;
  remainingMinor: number;
  percentUsed: number;
  exceeded: boolean;
} {
  const used = Math.max(0, Math.trunc(params.todayVolumeMinor));
  const limit = Math.max(1, Math.trunc(params.dailyLimitMinor));
  const remainingMinor = Math.max(0, limit - used);
  const percentUsed = Math.min(100, Math.round((used * 100) / limit));
  return {
    todayVolumeMinor: used,
    dailyLimitMinor: limit,
    remainingMinor,
    percentUsed,
    exceeded: used >= limit,
  };
}

export function validateAdminLimitUpdate(input: {
  kycTier?: string;
  dailyLimitMinor?: number | string;
  reason?: string;
}):
  | {
      ok: true;
      value: {
        kycTier: "sandbox_tier_1" | "sandbox_tier_2" | "sandbox_enterprise";
        dailyLimitMinor: number;
        reason: string;
      };
    }
  | { ok: false; error: string } {
  const kycTier = (input.kycTier ?? "").trim();
  if (!ALLOWED_KYC_TIERS.has(kycTier)) {
    return { ok: false, error: "Invalid KYC tier" };
  }

  const dailyLimitMinor = Number(input.dailyLimitMinor);
  if (
    !Number.isSafeInteger(dailyLimitMinor) ||
    dailyLimitMinor < 100_000 ||
    dailyLimitMinor > 500_000_000_000
  ) {
    return {
      ok: false,
      error:
        "dailyLimitMinor must be an integer between 100000 and 500000000000",
    };
  }

  const reason = (input.reason ?? "").trim();
  if (reason.length < 8) {
    return { ok: false, error: "Audit reason must be at least 8 characters" };
  }

  return {
    ok: true,
    value: {
      kycTier: kycTier as
        "sandbox_tier_1" | "sandbox_tier_2" | "sandbox_enterprise",
      dailyLimitMinor,
      reason,
    },
  };
}

export function validateAdminMerchantUpdate(input: {
  name?: string;
  city?: string;
  businessType?: string;
  status?: string;
  kycTier?: string;
  dailyLimitMinor?: number | string;
  reason?: string;
}):
  | {
      ok: true;
      value: {
        name: string;
        city: string;
        businessType: string;
        status: "active" | "pending" | "suspended";
        kycTier: "sandbox_tier_1" | "sandbox_tier_2" | "sandbox_enterprise";
        dailyLimitMinor: number;
        reason: string;
      };
    }
  | { ok: false; error: string } {
  const name = (input.name ?? "").trim();
  if (name.length < 3 || name.length > 100) {
    return { ok: false, error: "Merchant name must be 3 to 100 characters" };
  }
  const city = (input.city ?? "").trim();
  if (city.length < 2 || city.length > 60) {
    return { ok: false, error: "City is required" };
  }
  const businessType = (input.businessType ?? "").trim().toLowerCase();
  if (businessType.length < 2 || businessType.length > 40) {
    return { ok: false, error: "Business type is required" };
  }
  const status = (input.status ?? "").trim();
  if (!["active", "pending", "suspended"].includes(status)) {
    return { ok: false, error: "Invalid merchant status" };
  }

  const limitRes = validateAdminLimitUpdate({
    kycTier: input.kycTier,
    dailyLimitMinor: input.dailyLimitMinor,
    reason: input.reason,
  });
  if (!limitRes.ok) {
    return limitRes;
  }

  return {
    ok: true,
    value: {
      name,
      city,
      businessType,
      status: status as "active" | "pending" | "suspended",
      kycTier: limitRes.value.kycTier,
      dailyLimitMinor: limitRes.value.dailyLimitMinor,
      reason: limitRes.value.reason,
    },
  };
}
