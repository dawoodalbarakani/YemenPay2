import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPaymentLinkCheckoutUrl,
  formatUsageQuota,
  isLinkRedeemable,
} from "./payment-link-utils";

test("buildPaymentLinkCheckoutUrl handles trailing slashes and encoding", () => {
  assert.equal(
    buildPaymentLinkCheckoutUrl("https://pay.example.com/", "sanaa box"),
    "https://pay.example.com/pay/link/sanaa%20box",
  );
});

test("formatUsageQuota formats capped and unlimited quotas", () => {
  assert.equal(formatUsageQuota(2, 10, "Unlimited"), "2 / 10");
  assert.equal(formatUsageQuota(5, null, "Unlimited"), "5 / Unlimited");
});

test("isLinkRedeemable respects status, usage limit, and expiry", () => {
  const future = new Date(Date.now() + 60_000).toISOString();
  const past = new Date(Date.now() - 60_000).toISOString();
  assert.equal(
    isLinkRedeemable({
      status: "active",
      maxUses: 5,
      usedCount: 4,
      expiresAt: future,
    }),
    true,
  );
  assert.equal(
    isLinkRedeemable({
      status: "active",
      maxUses: 5,
      usedCount: 5,
      expiresAt: future,
    }),
    false,
  );
  assert.equal(
    isLinkRedeemable({
      status: "paused",
      maxUses: null,
      usedCount: 0,
      expiresAt: null,
    }),
    false,
  );
  assert.equal(
    isLinkRedeemable({
      status: "active",
      maxUses: null,
      usedCount: 0,
      expiresAt: past,
    }),
    false,
  );
});
