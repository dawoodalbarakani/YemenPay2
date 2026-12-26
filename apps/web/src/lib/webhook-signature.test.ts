import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSampleWebhookPayload,
  buildWebhookSigningInput,
  isValidSignatureHeaderFormat,
} from "./webhook-signature";

test("buildWebhookSigningInput formats timestamp and body with dot delimiter", () => {
  assert.equal(
    buildWebhookSigningInput(1766550000, '{"ok":true}'),
    '1766550000.{"ok":true}',
  );
});

test("buildSampleWebhookPayload outputs valid integer-minor-unit JSON", () => {
  const raw = buildSampleWebhookPayload({
    eventType: "payment.succeeded",
    merchantId: "mrc_sanaa_trade",
    timestampIso: "2026-12-23T22:00:00.000Z",
  });
  const parsed = JSON.parse(raw) as {
    type: string;
    merchantId: string;
    data: { amountMinor: number; currency: string };
  };
  assert.equal(parsed.type, "payment.succeeded");
  assert.equal(parsed.merchantId, "mrc_sanaa_trade");
  assert.equal(Number.isInteger(parsed.data.amountMinor), true);
  assert.equal(parsed.data.currency, "YER");
});

test("isValidSignatureHeaderFormat checks sha256=64-hex structure", () => {
  assert.equal(isValidSignatureHeaderFormat(`sha256=${"a".repeat(64)}`), true);
  assert.equal(isValidSignatureHeaderFormat("sha256=short"), false);
});
