import { isIP } from "node:net";

export const ALLOWED_WEBHOOK_EVENT_TYPES = new Set([
  "payment.succeeded",
  "payment.failed",
  "payment.refunded",
  "payment.dispute_opened",
  "payment.dispute_resolved",
  "payment.expired",
]);

export function validateWebhookEndpointInput(input: {
  url?: string;
  eventTypes?: string[];
  status?: string;
}):
  | {
      ok: true;
      value: {
        url: string;
        hostname: string;
        eventTypes: string[];
        status: "active" | "disabled";
      };
    }
  | { ok: false; error: string } {
  const rawUrl = (input.url ?? "").trim();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { ok: false, error: "Webhook URL is invalid" };
  }

  if (
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    (parsed.port && parsed.port !== "443")
  ) {
    return {
      ok: false,
      error: "Webhook URL must be a public HTTPS endpoint on port 443",
    };
  }

  const lowerHost = parsed.hostname.toLowerCase();
  if (
    ["localhost", "localhost.localdomain"].includes(lowerHost) ||
    lowerHost.endsWith(".local") ||
    lowerHost.endsWith(".internal") ||
    isIP(parsed.hostname)
  ) {
    return {
      ok: false,
      error: "Webhook host must be a public DNS hostname",
    };
  }

  const eventTypes = Array.isArray(input.eventTypes)
    ? Array.from(
        new Set(
          input.eventTypes
            .map((e) => String(e).trim())
            .filter((e) => ALLOWED_WEBHOOK_EVENT_TYPES.has(e)),
        ),
      )
    : [];
  if (eventTypes.length === 0) {
    return { ok: false, error: "Select at least one supported event type" };
  }

  const status = (input.status ?? "active").trim();
  if (!["active", "disabled"].includes(status)) {
    return { ok: false, error: "Status must be 'active' or 'disabled'" };
  }

  return {
    ok: true,
    value: {
      url: parsed.toString(),
      hostname: parsed.hostname,
      eventTypes,
      status: status as "active" | "disabled",
    },
  };
}
