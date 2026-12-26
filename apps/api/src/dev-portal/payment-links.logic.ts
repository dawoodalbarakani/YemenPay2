export const LINK_CURRENCIES = new Set(["YER", "USD", "SAR"]);
export const LINK_MODES = new Set(["direct_api", "redirect"]);

export interface PaymentLinkValidationInput {
  title?: string;
  description?: string;
  amountMinor?: number | string;
  currency?: string;
  interactionMode?: string;
  providerCode?: string;
  maxUses?: number | string | null;
  expiresInDays?: number | string | null;
}

export interface ValidatedPaymentLinkInput {
  title: string;
  description: string | null;
  amountMinor: number;
  currency: string;
  interactionMode: string;
  providerCode: string;
  maxUses: number | null;
  expiresAt: string | null;
}

export function validatePaymentLinkInput(
  input: PaymentLinkValidationInput,
  nowMs = Date.now(),
):
  | { ok: true; value: ValidatedPaymentLinkInput }
  | { ok: false; error: string } {
  const title = (input.title ?? "").trim();
  if (title.length < 3 || title.length > 80) {
    return {
      ok: false,
      error: "Payment link title must be between 3 and 80 characters",
    };
  }

  const parsedAmount = Number(input.amountMinor);
  if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
    return {
      ok: false,
      error:
        "amountMinor must be a positive integer (minor units, never float)",
    };
  }

  const currency = (input.currency ?? "YER").trim().toUpperCase();
  if (!LINK_CURRENCIES.has(currency)) {
    return { ok: false, error: "Unsupported currency" };
  }

  const interactionMode = (input.interactionMode ?? "direct_api").trim();
  if (!LINK_MODES.has(interactionMode)) {
    return { ok: false, error: "Unsupported interactionMode" };
  }

  const providerCode = (input.providerCode ?? "").trim();
  if (!providerCode) {
    return { ok: false, error: "providerCode is required" };
  }

  let maxUses: number | null = null;
  if (
    input.maxUses !== undefined &&
    input.maxUses !== null &&
    String(input.maxUses).trim() !== ""
  ) {
    const parsedMax = Number(input.maxUses);
    if (
      !Number.isSafeInteger(parsedMax) ||
      parsedMax < 1 ||
      parsedMax > 10000
    ) {
      return {
        ok: false,
        error: "maxUses must be an integer between 1 and 10000",
      };
    }
    maxUses = parsedMax;
  }

  let expiresAt: string | null = null;
  if (
    input.expiresInDays !== undefined &&
    input.expiresInDays !== null &&
    String(input.expiresInDays).trim() !== ""
  ) {
    const days = Number(input.expiresInDays);
    if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
      return {
        ok: false,
        error: "expiresInDays must be an integer between 1 and 365",
      };
    }
    expiresAt = new Date(nowMs + days * 86_400_000).toISOString();
  }

  const description = (input.description ?? "").trim().slice(0, 240) || null;

  return {
    ok: true,
    value: {
      title,
      description,
      amountMinor: parsedAmount,
      currency,
      interactionMode,
      providerCode,
      maxUses,
      expiresAt,
    },
  };
}

export type EffectiveLinkStatus =
  | "active"
  | "paused"
  | "suspended"
  | "exhausted"
  | "expired"
  | "merchant_inactive"
  | "provider_blocked";

export function evaluatePaymentLinkAvailability(params: {
  linkStatus: string;
  merchantStatus: string;
  providerStatus: string | null;
  providerSupportsDirectApi: number;
  providerSupportsRedirect: number;
  interactionMode: string;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  nowMs?: number;
}): {
  available: boolean;
  effectiveStatus: EffectiveLinkStatus;
  reason: string | null;
} {
  const nowMs = params.nowMs ?? Date.now();
  if (params.linkStatus === "suspended") {
    return {
      available: false,
      effectiveStatus: "suspended",
      reason: "This payment link has been suspended by an operator.",
    };
  }
  if (params.linkStatus === "paused") {
    return {
      available: false,
      effectiveStatus: "paused",
      reason: "This payment link is currently paused by the merchant.",
    };
  }
  if (params.merchantStatus !== "active") {
    return {
      available: false,
      effectiveStatus: "merchant_inactive",
      reason: "Merchant account is not active for checkout.",
    };
  }
  if (
    params.expiresAt &&
    Number.isFinite(Date.parse(params.expiresAt)) &&
    Date.parse(params.expiresAt) <= nowMs
  ) {
    return {
      available: false,
      effectiveStatus: "expired",
      reason: "This payment link has expired.",
    };
  }
  if (params.maxUses !== null && params.usedCount >= params.maxUses) {
    return {
      available: false,
      effectiveStatus: "exhausted",
      reason: "This payment link has reached its maximum number of uses.",
    };
  }
  if (params.providerStatus !== "active") {
    return {
      available: false,
      effectiveStatus: "provider_blocked",
      reason: "Requested provider is inactive; silent fallback is disabled.",
    };
  }
  if (
    (params.interactionMode === "direct_api" &&
      !params.providerSupportsDirectApi) ||
    (params.interactionMode === "redirect" && !params.providerSupportsRedirect)
  ) {
    return {
      available: false,
      effectiveStatus: "provider_blocked",
      reason: `Requested provider does not support ${params.interactionMode}; silent fallback is disabled.`,
    };
  }
  return { available: true, effectiveStatus: "active", reason: null };
}

export function slugifyLinkCode(title: string, suffixHex: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  return `${slug || "pay"}-${suffixHex.toLowerCase()}`;
}

export function validatePaymentLinkUpdate(
  input: {
    title?: string;
    description?: string | null;
    amountMinor?: number | string;
    maxUses?: number | string | null;
    status?: string;
  },
  currentUsedCount: number,
):
  | {
      ok: true;
      value: {
        title: string;
        description: string | null;
        amountMinor: number;
        maxUses: number | null;
        status: "active" | "paused";
      };
    }
  | { ok: false; error: string } {
  const title = (input.title ?? "").trim();
  if (title.length < 3 || title.length > 80) {
    return {
      ok: false,
      error: "Payment link title must be between 3 and 80 characters",
    };
  }

  const parsedAmount = Number(input.amountMinor);
  if (!Number.isSafeInteger(parsedAmount) || parsedAmount <= 0) {
    return {
      ok: false,
      error:
        "amountMinor must be a positive integer (minor units, never float)",
    };
  }

  let maxUses: number | null = null;
  if (
    input.maxUses !== undefined &&
    input.maxUses !== null &&
    String(input.maxUses).trim() !== ""
  ) {
    const parsedMax = Number(input.maxUses);
    if (
      !Number.isSafeInteger(parsedMax) ||
      parsedMax < 1 ||
      parsedMax > 10000
    ) {
      return {
        ok: false,
        error: "maxUses must be an integer between 1 and 10000",
      };
    }
    if (parsedMax < currentUsedCount) {
      return {
        ok: false,
        error: `maxUses (${parsedMax}) cannot be lower than existing redemptions (${currentUsedCount})`,
      };
    }
    maxUses = parsedMax;
  }

  const status = (input.status ?? "active").trim();
  if (!["active", "paused"].includes(status)) {
    return { ok: false, error: "Status must be 'active' or 'paused'" };
  }

  const description = (input.description ?? "").trim().slice(0, 240) || null;

  return {
    ok: true,
    value: {
      title,
      description,
      amountMinor: parsedAmount,
      maxUses,
      status: status as "active" | "paused",
    },
  };
}
