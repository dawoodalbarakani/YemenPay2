export function buildPaymentLinkCheckoutUrl(
  origin: string,
  code: string,
): string {
  const normalizedOrigin = origin.replace(/\/+$/, "");
  return `${normalizedOrigin}/pay/link/${encodeURIComponent(code)}`;
}

export function formatUsageQuota(
  usedCount: number,
  maxUses: number | null,
  unlimitedLabel: string,
): string {
  if (maxUses === null) {
    return `${usedCount} / ${unlimitedLabel}`;
  }
  return `${usedCount} / ${maxUses}`;
}

export function isLinkRedeemable(link: {
  status: string;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
}): boolean {
  if (link.status !== "active") return false;
  if (link.maxUses !== null && link.usedCount >= link.maxUses) return false;
  if (
    link.expiresAt &&
    Number.isFinite(Date.parse(link.expiresAt)) &&
    Date.parse(link.expiresAt) <= Date.now()
  ) {
    return false;
  }
  return true;
}
