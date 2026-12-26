import test from "node:test";
import assert from "node:assert/strict";
import {
  buildReceiptSummary,
  deriveReceiptNumber,
  formatReceiptText,
  maskPayerRef,
} from "./receipt-utils";

test("deriveReceiptNumber normalizes intent ID suffix cleanly", () => {
  assert.equal(deriveReceiptNumber("pi_seed_01"), "RCPT-PISEED01");
  assert.equal(deriveReceiptNumber("pi_abc12345"), "RCPT-ABC12345");
});

test("maskPayerRef retains only last 4 chars for privacy", () => {
  assert.equal(maskPayerRef("770123456"), "•••• 3456");
  assert.equal(maskPayerRef("7712"), "7712");
  assert.equal(maskPayerRef("   "), null);
});

test("buildReceiptSummary and formatReceiptText generate complete sandbox proof", () => {
  const summary = buildReceiptSummary({
    intentId: "pi_99112233",
    merchantName: "Sanaa Fresh Market",
    merchantCity: "Sanaa",
    providerDisplayName: "Kuraimi Pay (Sandbox)",
    providerReference: "KUR-SBX-88412A",
    amountFormatted: "2,500.00 YER",
    currency: "YER",
    description: "Weekly Grocery Box",
    payerRef: "770001234",
    timestampIso: "2026-12-23T20:00:00.000Z",
  });

  assert.equal(summary.receiptNumber, "RCPT-99112233");
  assert.equal(summary.maskedPayerRef, "•••• 1234");
  const text = formatReceiptText(summary);
  assert.match(text, /RCPT-99112233/);
  assert.match(text, /Sanaa Fresh Market \(Sanaa\)/);
  assert.match(text, /•••• 1234/);
  assert.doesNotMatch(text, /770001234/);
});
