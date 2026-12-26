import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatMinorAmount(
  minor: number,
  currency: string,
  locale: "en" | "ar" = "en",
): string {
  const safeMinor = Number.isFinite(minor) ? Math.trunc(minor) : 0;
  const whole = Math.trunc(safeMinor / 100);
  const fraction = Math.abs(safeMinor % 100)
    .toString()
    .padStart(2, "0");
  const formattedWhole = new Intl.NumberFormat(
    locale === "ar" ? "ar-YE" : "en-US",
  ).format(whole);
  const sign = safeMinor < 0 && whole === 0 ? "-" : "";
  return `${sign}${formattedWhole}.${fraction} ${currency}`;
}

export function formatDateTime(
  iso: string,
  locale: "en" | "ar" = "en",
): string {
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function statusTextClass(status: string): string {
  switch (status) {
    case "succeeded":
    case "active":
    case "delivered":
    case "completed":
    case "matched":
    case "approved_match":
      return "text-[#107c10] dark:text-[#54b054]";
    case "pending":
    case "unknown":
    case "created":
    case "submitted":
    case "needs_review":
    case "amount_mismatch":
    case "missing_internal":
    case "missing_provider":
    case "escalated":
    case "sandbox_scaffold":
    case "awaiting_provider_docs":
    case "retrying":
      return "text-[#986f0b] dark:text-[#f7b955]";
    case "failed":
    case "cancelled":
    case "suspended":
    case "dead":
    case "inactive":
    case "adjustment_required":
      return "text-[#c50f1f] dark:text-[#f1707b]";
    default:
      return "text-muted-foreground";
  }
}

export function humanizeCode(value: string): string {
  return value.replaceAll("_", " ");
}

function escapeCsvCell(value: unknown): string {
  let str = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replaceAll('"', '""')}"`;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<unknown>>,
): void {
  const lines = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ];
  const blob = new Blob([lines.join("\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.setAttribute("download", filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
