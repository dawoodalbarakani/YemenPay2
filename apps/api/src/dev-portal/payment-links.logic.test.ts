import test from "node:test";
import assert from "node:assert/strict";
import {
  evaluatePaymentLinkAvailability,
  slugifyLinkCode,
  validatePaymentLinkInput,
  validatePaymentLinkUpdate,
} from "./payment-links.logic";

test("validatePaymentLinkInput rejects float amounts and short titles", () => {
  const floatRes = validatePaymentLinkInput({
    title: "Coffee Box",
    amountMinor: 12.5,
    currency: "YER",
    interactionMode: "direct_api",
    providerCode: "kuraimi_sandbox",
  });
  assert.equal(floatRes.ok, false);

  const shortTitle = validatePaymentLinkInput({
    title: "AB",
    amountMinor: 1500,
    currency: "YER",
    interactionMode: "direct_api",
    providerCode: "kuraimi_sandbox",
  });
  assert.equal(shortTitle.ok, false);
});

test("validatePaymentLinkInput accepts valid integer minor units and bounds", () => {
  const fixedNow = Date.parse("2026-12-01T00:00:00.000Z");
  const valid = validatePaymentLinkInput(
    {
      title: "Sanaa Fiber Plan",
      description: "Monthly 50Mbps subscription",
      amountMinor: "35000",
      currency: "yer",
      interactionMode: "direct_api",
      providerCode: "kuraimi_sandbox",
      maxUses: 10,
      expiresInDays: 7,
    },
    fixedNow,
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.value.amountMinor, 35000);
    assert.equal(valid.value.currency, "YER");
    assert.equal(valid.value.maxUses, 10);
    assert.equal(valid.value.expiresAt, "2026-12-08T00:00:00.000Z");
  }
});

test("evaluatePaymentLinkAvailability enforces no-fallback and exhaustion rules", () => {
  const base = {
    linkStatus: "active",
    merchantStatus: "active",
    providerStatus: "active",
    providerSupportsDirectApi: 1,
    providerSupportsRedirect: 0,
    interactionMode: "direct_api",
    maxUses: 3,
    usedCount: 1,
    expiresAt: null,
    nowMs: Date.parse("2026-12-01T00:00:00.000Z"),
  };

  assert.equal(evaluatePaymentLinkAvailability(base).available, true);

  const exhausted = evaluatePaymentLinkAvailability({ ...base, usedCount: 3 });
  assert.equal(exhausted.available, false);
  assert.equal(exhausted.effectiveStatus, "exhausted");

  const modeBlocked = evaluatePaymentLinkAvailability({
    ...base,
    interactionMode: "redirect",
  });
  assert.equal(modeBlocked.available, false);
  assert.equal(modeBlocked.effectiveStatus, "provider_blocked");

  const suspended = evaluatePaymentLinkAvailability({
    ...base,
    linkStatus: "suspended",
  });
  assert.equal(suspended.available, false);
  assert.equal(suspended.effectiveStatus, "suspended");
});

test("slugifyLinkCode produces clean URL-safe codes", () => {
  assert.equal(
    slugifyLinkCode("Sanaa Fresh Market!!", "a1b2"),
    "sanaa-fresh-market-a1b2",
  );
  assert.equal(slugifyLinkCode("طلب دفع", "f00d"), "pay-f00d");
});

test("validatePaymentLinkUpdate guards integer amounts and usedCount floor", () => {
  const tooLow = validatePaymentLinkUpdate(
    {
      title: "Updated Fiber",
      amountMinor: 40000,
      maxUses: 2,
      status: "active",
    },
    3,
  );
  assert.equal(tooLow.ok, false);

  const ok = validatePaymentLinkUpdate(
    {
      title: "Updated Fiber",
      description: "Q1 promo",
      amountMinor: 40000,
      maxUses: 5,
      status: "paused",
    },
    3,
  );
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.amountMinor, 40000);
    assert.equal(ok.value.status, "paused");
  }
});
